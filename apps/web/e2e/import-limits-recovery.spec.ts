import { setOffline } from "./offline";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import AxeBuilder from "./axe";
import { IMPORT_LIMITS, SKILL, VERSION } from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

const draft = "https://github.com/example/private-draft";
const imported = {
  shape: "skill",
  skills: [
    {
      skill_id: SKILL,
      version_id: VERSION,
      version_number: 2,
      content_hash: "a".repeat(64),
      path: "skill",
      duplicate: false,
      findings: { errors: [], warnings: [], infos: [] },
    },
  ],
  refused: [],
  excluded_components: [],
};

async function uploadReceiver(writes: Buffer[]) {
  const receiver = createServer(async (request, response) => {
    const headers = {
      "Access-Control-Allow-Origin": request.headers.origin ?? "http://127.0.0.1:4173",
      "Access-Control-Allow-Credentials": "true",
      "Access-Control-Allow-Headers": "accept, content-type",
      "Content-Type": "application/json",
    };
    if (request.method === "OPTIONS") {
      response.writeHead(204, headers).end();
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    writes.push(Buffer.concat(chunks));
    response.writeHead(201, headers).end(JSON.stringify(imported));
  });
  await new Promise<void>((resolve, reject) => {
    receiver.once("error", reject);
    receiver.listen(0, "127.0.0.1", resolve);
  });
  return receiver;
}

for (const width of [375, 1280]) {
  test(`upload readiness explains missing and empty files and recovers without stale inputs at ${width}px`, async ({
    page,
  }) => {
    await stubPlatform(page);
    await page.setViewportSize({ width, height: 900 });
    const writes: Buffer[] = [];
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const receiver = await uploadReceiver(writes);
    try {
      await page.route("**/skills/import/upload", (route) =>
        route.continue({
          url: `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/upload`,
        }),
      );
      await page.goto("/workspace/import");
      const url = page.getByRole("textbox", { name: "URL", exact: true });
      await url.fill(draft);
      const submit = page.getByRole("button", { name: "開始匯入", exact: true });
      await expect(submit).toBeEnabled();
      await page.getByRole("radio", { name: "上傳 zip", exact: true }).check();
      const file = page.getByLabel("小工具 zip", { exact: true });
      const refusal = page.locator("#import-refusal");
      await expect(refusal).toHaveText("請先選擇要匯入的 zip 套件。");
      await expect(submit).toBeDisabled();
      await expect(submit).toHaveAttribute("aria-describedby", "import-refusal");
      await page.locator(".import-source form").dispatchEvent("submit");
      expect(writes).toEqual([]);
      await file.focus();
      await file.setInputFiles({
        name: "empty.zip",
        mimeType: "application/zip",
        buffer: Buffer.alloc(0),
      });
      await expect(refusal).toHaveText(
        "empty.zip 是空檔案，請重新選擇有內容的 zip 套件。沒有送出。",
      );
      await expect(file).toHaveAttribute("aria-invalid", "true");
      await expect(file).toHaveAttribute("aria-describedby", "import-refusal");
      await expect(file).toBeEnabled();
      await expect(refusal).toBeInViewport({ ratio: 1 });
      await page.locator(".import-source form").dispatchEvent("submit");
      expect(writes).toEqual([]);
      await page.screenshot({ path: test.info().outputPath("import-empty-file.png") });
      await page.getByRole("radio", { name: "GitHub 或允許的 URL", exact: true }).check();
      await expect(url).toHaveValue(draft);
      await expect(submit).toBeEnabled();
      await expect(refusal).toHaveCount(0);
      await page.getByRole("radio", { name: "上傳 zip", exact: true }).check();
      await expect(refusal).toContainText("empty.zip 是空檔案");
      const replacement = Buffer.from("replacement archive");
      await file.setInputFiles({
        name: "replacement.zip",
        mimeType: "application/zip",
        buffer: replacement,
      });
      await expect(submit).toBeEnabled();
      await expect(refusal).toHaveCount(0);
      await file.setInputFiles([]);
      await expect(refusal).toHaveText("請先選擇要匯入的 zip 套件。");
      await expect(submit).toBeDisabled();
      await page.locator(".import-source form").dispatchEvent("submit");
      expect(writes).toEqual([]);
      await file.setInputFiles({
        name: "replacement.zip",
        mimeType: "application/zip",
        buffer: replacement,
      });
      await expect(submit).toBeEnabled();
      await submit.focus();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("status").filter({ hasText: "匯入完成" })).toBeFocused();
      expect(writes).toEqual([replacement]);
      expect(errors).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(
        false,
      );
    } finally {
      await new Promise<void>((resolve, reject) =>
        receiver.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });
}

for (const failure of ["server", "network", "malformed"]) {
  for (const source of ["url", "upload"]) {
    test(`${failure} import limits retain the ${source} draft and retry only the read on a phone`, async ({
      page,
    }) => {
      await stubPlatform(page);
      await page.setViewportSize({ width: 375, height: 900 });
      let failed = true;
      let writes = 0;
      await page.route("**/skills/import/limits", (route) => {
        if (!failed) return route.fulfill({ json: IMPORT_LIMITS });
        if (failure === "network") return route.abort("failed");
        if (failure === "malformed")
          return route.fulfill({ json: { allowed_hosts: "github.com" } });
        return route.fulfill({ status: 503, json: { error: "service unavailable" } });
      });
      await page.route(`**/skills/import/${source}`, (route) => {
        writes += 1;
        return route.fulfill({ status: 201, json: imported });
      });
      await page.goto("/workspace/import");
      const rules = page.getByRole("region", { name: "匯入前檢查", exact: true });
      await expect(rules.getByRole("alert")).toHaveText("無法讀取匯入限制。請重新讀取後再送出。");
      await expect(rules).not.toContainText("來源限");
      await expect(rules.getByRole("status")).toHaveCount(0);
      await expect(page.locator(".auth-name")).toHaveText("tester");
      if (source === "url")
        await page.getByRole("textbox", { name: "URL", exact: true }).fill(draft);
      else {
        await page.getByRole("radio", { name: "上傳 zip", exact: true }).check();
        await page.getByLabel("小工具 zip", { exact: true }).setInputFiles({
          name: "private.zip",
          mimeType: "application/zip",
          buffer: Buffer.from("zip draft"),
        });
      }
      const submit = page.getByRole("button", { name: "開始匯入", exact: true });
      await expect(submit).toBeDisabled();
      await expect(submit).toHaveAttribute("aria-describedby", "import-rules-unavailable");
      await expect(page.locator("#import-rules-unavailable")).toHaveText(
        "匯入限制尚未確認，請先讀取成功後再送出。",
      );
      await page.locator(".import-source form").dispatchEvent("submit");
      expect(writes).toBe(0);
      await rules.getByRole("alert").scrollIntoViewIfNeeded();
      await expect(rules.getByRole("alert")).toBeInViewport({ ratio: 1 });
      await page.screenshot({
        path: test.info().outputPath("import-limits-unavailable.png"),
      });
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      failed = false;
      await rules.getByRole("button", { name: "再試一次", exact: true }).click();
      await expect(page.getByRole("heading", { name: "匯入前檢查", exact: true })).toBeFocused();
      await expect(rules).toContainText("zip 最大 10 MB");
      await expect(rules).toContainText("來源限 github.com");
      await expect(rules.getByRole("alert")).toHaveCount(0);
      await expect(submit).toBeEnabled();
      if (source === "url")
        await expect(page.getByRole("textbox", { name: "URL", exact: true })).toHaveValue(draft);
      else
        expect(
          await page
            .getByLabel("小工具 zip", { exact: true })
            .evaluate((input: HTMLInputElement) => input.files?.[0]?.name),
        ).toBe("private.zip");
      expect(writes).toBe(0);
      await submit.click();
      await expect(page.getByRole("status").filter({ hasText: "匯入完成" })).toBeVisible();
      expect(writes).toBe(1);
    });
  }
}

test("pending import limits keep an editable draft without submitting it", async ({ page }) => {
  await stubPlatform(page);
  await page.setViewportSize({ width: 375, height: 900 });
  let release!: () => void;
  let started!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const readStarted = new Promise<void>((resolve) => {
    started = resolve;
  });
  let writes = 0;
  await page.route("**/skills/import/limits", async (route) => {
    started();
    await gate;
    return route.fulfill({ json: IMPORT_LIMITS });
  });
  await page.route("**/skills/import/url", (route) => {
    writes += 1;
    return route.fulfill({ status: 201, json: imported });
  });
  try {
    await page.goto("/workspace/import");
    await readStarted;
    await expect(page.locator(".auth-name")).toHaveText("tester");
    await expect(page.getByText("正在讀取匯入限制…", { exact: true })).toBeVisible();
    const input = page.getByRole("textbox", { name: "URL", exact: true });
    await input.fill(draft);
    await expect(page.getByRole("button", { name: "開始匯入", exact: true })).toBeDisabled();
    await page.locator(".import-source form").dispatchEvent("submit");
    expect(writes).toBe(0);
    release();
    await expect(page.getByRole("button", { name: "開始匯入", exact: true })).toBeEnabled();
    await expect(input).toHaveValue(draft);
    expect(writes).toBe(0);
    await page.getByRole("button", { name: "開始匯入", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "匯入完成" })).toBeVisible();
    expect(writes).toBe(1);
  } finally {
    release();
  }
});

test("an offline return withholds cached import limits until the paused read resumes", async ({
  page,
}) => {
  await stubPlatform(page);
  await page.setViewportSize({ width: 375, height: 900 });
  let writes = 0;
  await page.route("**/skills/import/url", (route) => {
    writes += 1;
    return route.fulfill({ status: 201, json: imported });
  });
  await page.goto("/workspace/import");
  const rules = page.getByRole("region", { name: "匯入前檢查", exact: true });
  await expect(rules).toContainText("zip 最大 10 MB");
  await page.getByRole("link", { name: "Skill Hub", exact: true }).click();
  await expect(page.getByRole("heading", { name: "匯入小工具", exact: true })).toHaveCount(0);
  await expect(page.locator("main h1")).toBeVisible();
  try {
    await setOffline(page, true);
    await page.goBack();
    await expect(rules.getByRole("status")).toHaveText("等待連線以讀取匯入限制…");
    await expect(rules).not.toContainText("zip 最大 10 MB");
    const input = page.getByRole("textbox", { name: "URL", exact: true });
    await input.fill(draft);
    await expect(page.getByRole("button", { name: "開始匯入", exact: true })).toBeDisabled();
    expect(writes).toBe(0);
    await setOffline(page, false);
    await expect(rules).toContainText("zip 最大 10 MB");
    await expect(page.locator(".auth-name")).toHaveText("tester");
    await expect(page.getByRole("button", { name: "開始匯入", exact: true })).toBeEnabled();
    await expect(input).toHaveValue(draft);
    expect(writes).toBe(0);
    await page.getByRole("button", { name: "開始匯入", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "匯入完成" })).toBeVisible();
    expect(writes).toBe(1);
  } finally {
    await setOffline(page, false);
  }
});

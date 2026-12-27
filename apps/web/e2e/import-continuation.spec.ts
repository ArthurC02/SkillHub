import { expect, test, type Page } from "@playwright/test";
import { SKILL, VERSION } from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";
import AxeBuilder, { auditsAccessibility } from "./axe";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

const receipt = {
  shape: "skill",
  skills: [
    {
      path: "",
      skill_id: SKILL,
      version_id: VERSION,
      version_number: 2,
      content_hash: "a".repeat(64),
      duplicate: false,
      findings: { errors: [], warnings: [], infos: [] },
    },
  ],
  refused: [],
  excluded_components: [],
};
const submit = (page: Page) => page.getByRole("button", { name: "開始匯入", exact: true });
const versionLink = (page: Page) =>
  page.getByRole("link", { name: "開啟 v2 並繼續驗證", exact: true });

async function openImport(page: Page, width: number) {
  await stubPlatform(page);
  await page.setViewportSize({ width, height: 900 });
  await page.goto("/workspace/import");
  await expect(submit(page)).toBeEnabled();
  await page.evaluate(() => document.fonts.ready);
}

for (const width of [375, 1280]) {
  test(`switching import sources preserves the chosen zip and sends its bytes at ${width}px`, async ({
    page,
  }) => {
    await openImport(page, width);
    const url = page.getByLabel("URL", { exact: true });
    await url.fill("https://github.com/example/url-draft");
    await page.getByRole("radio", { name: "上傳 zip", exact: true }).check();
    const file = page.getByLabel("小工具 zip", { exact: true });
    await file.setInputFiles({
      name: "chosen.zip",
      mimeType: "application/zip",
      buffer: Buffer.from("chosen package bytes"),
    });
    await page.getByRole("radio", { name: "GitHub 或允許的 URL", exact: true }).check();
    await expect(url).toHaveValue("https://github.com/example/url-draft");
    await expect(file).toBeHidden();
    await page.getByRole("radio", { name: "上傳 zip", exact: true }).check();
    expect(await file.evaluate((input: HTMLInputElement) => input.files?.[0]?.name)).toBe(
      "chosen.zip",
    );
    const bodies: string[] = [];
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
      bodies.push(Buffer.concat(chunks).toString("utf8"));
      response.writeHead(201, headers).end(JSON.stringify(receipt));
    });
    await new Promise<void>((resolve, reject) => {
      receiver.once("error", reject);
      receiver.listen(0, "127.0.0.1", resolve);
    });
    try {
      await page.route("**/skills/import/upload", (route) =>
        route.continue({
          url: `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/upload`,
        }),
      );
      await submit(page).click();
      await expect(versionLink(page)).toBeVisible();
      expect(bodies).toEqual(["chosen package bytes"]);
    } finally {
      await new Promise<void>((resolve, reject) =>
        receiver.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });

  test(`an inactive empty file does not block a URL import at ${width}px`, async ({ page }) => {
    await openImport(page, width);
    await page.getByRole("radio", { name: "上傳 zip", exact: true }).check();
    await page.getByRole("radio", { name: "GitHub 或允許的 URL", exact: true }).check();
    await page.getByLabel("URL", { exact: true }).fill("https://github.com/example/active");
    const requests: unknown[] = [];
    await page.route("**/skills/import/url", (route) => {
      requests.push(route.request().postDataJSON());
      return route.fulfill({ status: 201, json: receipt });
    });
    await submit(page).click();
    await expect(versionLink(page)).toBeVisible();
    expect(requests).toEqual([{ url: "https://github.com/example/active" }]);
  });

  test(`clearing a retained zip prevents another upload at ${width}px`, async ({ page }) => {
    await openImport(page, width);
    await page.getByRole("radio", { name: "上傳 zip", exact: true }).check();
    const file = page.getByLabel("小工具 zip", { exact: true });
    await file.setInputFiles({
      name: "chosen.zip",
      mimeType: "application/zip",
      buffer: Buffer.from("chosen"),
    });
    await page.getByRole("radio", { name: "GitHub 或允許的 URL", exact: true }).check();
    await page.getByRole("radio", { name: "上傳 zip", exact: true }).check();
    await file.setInputFiles([]);
    let posts = 0;
    await page.route("**/skills/import/upload", (route) => {
      posts++;
      return route.fulfill({ status: 201, json: receipt });
    });
    await submit(page).click();
    expect(await file.evaluate((input: HTMLInputElement) => input.validity.valueMissing)).toBe(
      true,
    );
    expect(posts).toBe(0);
    await expect(versionLink(page)).toHaveCount(0);
  });

  test(`an import result offers keyboard continuation for each submission at ${width}px`, async ({
    page,
  }) => {
    await openImport(page, width);
    let posts = 0;
    await page.route("**/skills/import/url", (route) => {
      posts++;
      return route.fulfill({
        status: 201,
        json: { ...receipt, skills: [{ ...receipt.skills[0], duplicate: posts > 1 }] },
      });
    });
    await page.getByLabel("URL", { exact: true }).fill("https://github.com/example/submitted");
    for (let attempt = 1; attempt <= 2; attempt++) {
      await submit(page).click();
      const outcome = page.getByRole("status").filter({ hasText: "匯入完成" });
      await expect(outcome).toBeFocused();
      await expect(outcome).toBeInViewport();
      await expect(outcome).toContainText("github.com/example/submitted");
      await page.keyboard.press("Tab");
      await expect(versionLink(page)).toBeFocused();
      await expect(versionLink(page)).toHaveAttribute(
        "href",
        `/skills/${SKILL}/versions/${VERSION}`,
      );
      if (attempt === 2)
        await expect(
          page.getByText("相同內容已存在，沿用既有版本。", { exact: false }),
        ).toBeVisible();
    }
    expect(posts).toBe(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    if (auditsAccessibility(test.info())) {
      const result = await new AxeBuilder({ page }).include("main").analyze();
      expect(result.passes.length).toBeGreaterThan(0);
      expect(result.testEngine.version).not.toBe("not run");
      expect(result.violations).toEqual([]);
      expect(result.incomplete).toEqual([]);
    }
    await page.screenshot({ path: test.info().outputPath("import-continuation.png") });
  });

  test(`focusing the submitted URL while waiting keeps the editing focus at ${width}px`, async ({
    page,
  }) => {
    await openImport(page, width);
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/skills/import/url", async (route) => {
      await held;
      return route.fulfill({ status: 201, json: receipt });
    });
    try {
      const url = page.getByLabel("URL", { exact: true });
      await url.fill("https://github.com/example/submitted");
      await submit(page).click();
      await expect(page.getByRole("button", { name: "匯入中…", exact: true })).toBeDisabled();
      await url.focus();
      await expect(url).toBeFocused();
      const scroll = await page.evaluate(() => scrollY);
      release();
      await expect(versionLink(page)).toBeVisible();
      await expect(url).toBeFocused();
      expect(await page.evaluate(() => scrollY)).toBe(scroll);
    } finally {
      release();
    }
  });

  for (const failed of [false, true]) {
    test(`a pending import ${failed ? "refusal" : "success"} preserves a newer source draft at ${width}px`, async ({
      page,
    }) => {
      await openImport(page, width);
      let release!: () => void;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      const requests: unknown[] = [];
      await page.route("**/skills/import/url", async (route) => {
        requests.push(route.request().postDataJSON());
        await held;
        return route.fulfill({
          status: failed ? 400 : 201,
          json: failed ? { message: "invalid package" } : receipt,
        });
      });
      try {
        const url = page.getByLabel("URL", { exact: true });
        await url.fill("https://github.com/example/submitted");
        await submit(page).click();
        await expect(page.getByRole("button", { name: "匯入中…", exact: true })).toBeDisabled();
        await url.fill("https://github.com/example/new-draft");
        await expect(url).toBeFocused();
        const scroll = await page.evaluate(() => scrollY);
        release();
        if (failed) await expect(page.getByLabel("匯入結果", { exact: true })).toBeVisible();
        else await expect(versionLink(page)).toBeVisible();
        await expect(url).toBeFocused();
        await expect(url).toHaveValue("https://github.com/example/new-draft");
        await expect(
          page.getByText("目前選擇的來源已有變更，尚未送出目前的來源。", { exact: false }),
        ).toBeVisible();
        expect(await page.evaluate(() => scrollY)).toBe(scroll);
        expect(requests).toEqual([{ url: "https://github.com/example/submitted" }]);
      } finally {
        release();
      }
    });
  }
}

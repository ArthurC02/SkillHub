import { expect, test, type Page } from "@playwright/test";
import { IMPORT_LIMITS, SKILL, VERSION } from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

const RECEIPT = {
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
const CORRECTED = "https://github.com/example/corrected";
const CREDENTIALS = "請移除網址中的帳號密碼與 @";
const QUERY = "請移除網址中 ? 後的查詢字串";
const FRAGMENT = "請移除網址中 # 後的錨點";
const cases = [
  ["credentials", [["https://reader:sample-pass@github.com/example/skill", CREDENTIALS]]],
  ["empty userinfo", [["https://@github.com/example/skill", CREDENTIALS]]],
  ["query", [["https://github.com/example/skill?token=private-token", QUERY]]],
  ["fragment", [["https://github.com/example/skill#private-anchor", FRAGMENT]]],
  [
    "multiple components",
    [
      [
        "https://reader:sample-pass@github.com/example/skill?token=private-token#private-anchor",
        CREDENTIALS,
      ],
      ["https://github.com/example/skill?token=private-token#private-anchor", QUERY],
      ["https://github.com/example/skill#private-anchor", FRAGMENT],
    ],
  ],
  [
    "outside host",
    [[`https://${"a".repeat(60)}.${"b".repeat(60)}.example.com/skill`, "不在允許的來源"]],
  ],
] as const;

async function start(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await stubPlatform(page);
  const writes: string[] = [],
    errors: string[] = [];
  page.on("request", (request) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method()))
      writes.push(new URL(request.url()).pathname);
  });
  page.on("pageerror", (error) => errors.push(String(error)));
  return { writes, errors };
}

async function checkLayout(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

async function receiveUpload(result: unknown) {
  const bodies: string[] = [];
  const server = createServer(async (request, response) => {
    const headers = {
      "Access-Control-Allow-Origin": request.headers.origin ?? "http://127.0.0.1:4173",
      "Access-Control-Allow-Credentials": "true",
      "Access-Control-Allow-Headers": "accept, content-type",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Content-Type": "application/json",
    };
    if (request.method === "OPTIONS") {
      response.writeHead(204, headers).end();
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const body = Buffer.concat(chunks);
    bodies.push(body.length < 1024 ? body.toString("utf8") : `${body.length} bytes`);
    response.writeHead(201, headers).end(JSON.stringify(result));
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    bodies,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  };
}

async function continueImport(page: Page) {
  const outcome = page.getByRole("status").filter({ hasText: "匯入完成" });
  await expect(outcome).toBeFocused();
  await expect(outcome).toBeInViewport();
  await page.keyboard.press("Tab");
  const continuation = page.getByRole("link", { name: "開啟 v2 並繼續驗證", exact: true });
  await expect(continuation).toBeFocused();
  await expect(continuation).toHaveAttribute("href", `/skills/${SKILL}/versions/${VERSION}`);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(`http://127.0.0.1:4173/skills/${SKILL}/versions/${VERSION}`);
  await expect(
    page.getByRole("heading", { level: 1, name: "PDF Summariser v2", exact: true }),
  ).toBeVisible();
}

for (const width of [375, 1280]) {
  for (const [name, steps] of cases) {
    test(`an import URL with ${name} can be corrected and submitted by keyboard at ${width}px`, async ({
      page,
    }) => {
      const state = await start(page, width);
      const urls: unknown[] = [];
      await page.route("**/skills/import/url", (route) => {
        urls.push(route.request().postDataJSON());
        return route.fulfill({ status: 201, json: RECEIPT });
      });
      await page.goto("/workspace/import");
      const submit = page.getByRole("button", { name: "開始匯入", exact: true });
      await expect(submit).toBeEnabled();
      const input = page.getByLabel("URL", { exact: true });
      expect(steps.length).toBeGreaterThan(0);
      for (const [value, reason] of steps) {
        await input.fill(value);
        await expect(input).toHaveValue(value);
        await expect(input).toBeFocused();
        await expect(input).toHaveAttribute("aria-invalid", "true");
        await expect(input).toHaveAccessibleDescription(new RegExp(reason.replace(/[?]/g, "\\?")));
        const feedback = page.locator("#import-refusal");
        await expect(feedback).toContainText(reason);
        await expect(feedback).toBeInViewport({ ratio: 1 });
        await expect(feedback).not.toContainText(/sample-pass|private-token|private-anchor/);
        await expect(submit).toBeDisabled();
        await input.press("Enter");
        await page.locator(".import-source form").dispatchEvent("submit");
        expect(state.writes).toEqual([]);
        await checkLayout(page);
      }
      await page.screenshot({ path: test.info().outputPath("source-correction.png") });
      await input.fill(CORRECTED);
      await expect(input).toBeFocused();
      await expect(input).not.toHaveAttribute("aria-invalid");
      await expect(input).not.toHaveAttribute("aria-describedby");
      await expect(page.locator("#import-refusal")).toHaveCount(0);
      await expect(submit).toBeEnabled();
      await input.press("Enter");
      await continueImport(page);
      expect(urls).toEqual([{ url: CORRECTED }]);
      expect(state.writes).toEqual(["/skills/import/url"]);
      expect(state.errors).toEqual([]);
      await checkLayout(page);
    });
  }

  for (const view of ["import", "version"] as const) {
    test(`an oversized ${view} zip can be corrected without losing its context at ${width}px`, async ({
      page,
    }) => {
      const state = await start(page, width);
      const endpoint = view === "import" ? "/skills/import/upload" : `/skills/${SKILL}/versions`;
      const receiver = await receiveUpload(
        view === "import"
          ? RECEIPT
          : {
              skill_id: SKILL,
              version_id: VERSION,
              version_number: 2,
              content_hash: "a".repeat(64),
              duplicate: true,
              findings: { errors: [], warnings: [], infos: [] },
            },
      );
      try {
        await page.route(`**${endpoint}`, (route) => {
          if (route.request().method() !== "POST") return route.fallback();
          return route.continue({ url: receiver.url + endpoint });
        });
        await page.goto(
          view === "import" ? "/workspace/import" : `/skills/${SKILL}/versions/${VERSION}`,
        );
        if (view === "import")
          await page.getByRole("radio", { name: "上傳 zip", exact: true }).check();
        const submit = page.getByRole("button", {
          name: view === "import" ? "開始匯入" : "上傳成新版本",
          exact: true,
        });
        await expect(submit).toBeEnabled();
        const input = page.getByLabel("小工具 zip", { exact: true });
        const fileName = "oversized-" + "x".repeat(100) + ".zip";
        await input.setInputFiles({
          name: fileName,
          mimeType: "application/zip",
          buffer: Buffer.alloc(IMPORT_LIMITS.max_zip_bytes + 1),
        });
        await input.focus();
        await expect(input).toHaveAttribute("aria-invalid", "true");
        await expect(input).toHaveAccessibleDescription(/超過 zip 上限/);
        const feedback = page.locator(
          view === "import" ? "#import-refusal" : `#version-upload-${SKILL}-oversize`,
        );
        await expect(feedback).toContainText(fileName);
        await expect(feedback).toBeInViewport({ ratio: 1 });
        await expect(submit).toBeDisabled();
        await page
          .locator(view === "import" ? ".import-source form" : "form.version-upload")
          .dispatchEvent("submit");
        expect(state.writes).toEqual([]);
        await checkLayout(page);
        await page.screenshot({ path: test.info().outputPath("file-correction.png") });
        if (view === "import") {
          await page.getByRole("radio", { name: "GitHub 或允許的 URL", exact: true }).check();
          await expect(input).not.toHaveAttribute("aria-invalid");
          await expect(input).not.toHaveAttribute("aria-describedby");
          await page.getByRole("radio", { name: "上傳 zip", exact: true }).check();
          await expect(input).toHaveAttribute("aria-invalid", "true");
        }
        await input.setInputFiles({
          name: "corrected.zip",
          mimeType: "application/zip",
          buffer: Buffer.from("corrected package bytes"),
        });
        await input.focus();
        await expect(input).not.toHaveAttribute("aria-invalid");
        await expect(input).not.toHaveAttribute("aria-describedby");
        await expect(feedback).toHaveCount(0);
        await expect(submit).toBeEnabled();
        await submit.click();
        if (view === "import") await continueImport(page);
        else {
          const continuation = page.getByRole("link", { name: "開啟 v2 並繼續驗證", exact: true });
          await expect(continuation).toBeFocused();
          await expect(continuation).toHaveAttribute(
            "href",
            `/skills/${SKILL}/versions/${VERSION}`,
          );
          await expect(
            page.getByText("這份內容與現有的 v2 完全相同，沒有建立新版本。", { exact: true }),
          ).toBeVisible();
        }
        expect(receiver.bodies).toEqual(["corrected package bytes"]);
        expect(state.writes).toEqual([endpoint]);
        expect(state.errors).toEqual([]);
        await checkLayout(page);
      } finally {
        await receiver.close();
      }
    });
  }
}

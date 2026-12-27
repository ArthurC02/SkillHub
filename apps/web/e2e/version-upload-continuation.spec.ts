import { expect, test, type Page, type Locator } from "@playwright/test";
import { SKILL, VERSION, SKILL_VERSIONS } from "../src/testing/fixtures/platform";
import AxeBuilder, { auditsAccessibility } from "./axe";
import { stubPlatform } from "./stub";

const NEXT = "abcdef01-2345-4789-abcd-0123456789ab";
const RECEIPT = {
  skill_id: SKILL,
  version_id: NEXT,
  version_number: 3,
  content_hash: "sha256:next",
  duplicate: false,
  findings: { errors: [], warnings: [], infos: [] },
};

async function inspectLayout(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (auditsAccessibility(test.info())) {
    const report = await new AxeBuilder({ page }).include("main").analyze();
    expect(report.passes.length).toBeGreaterThan(0);
    expect(report.testEngine.version).not.toBe("not run");
    expect(report.violations).toEqual([]);
    expect(report.incomplete).toEqual([]);
  }
}

async function verifyWaitingContinuation(
  page: Page,
  outcome: string,
  result: Locator,
  upload: Locator,
) {
  await expect(result).toBeFocused();
  await expect(result).toBeInViewport();
  await page.screenshot({ path: test.info().outputPath("version-upload-receipt.png") });
  if (outcome === "success" || outcome === "duplicate") {
    await expect(result).toHaveAttribute(
      "href",
      `/skills/${SKILL}/versions/${outcome === "duplicate" ? VERSION : NEXT}`,
    );
    await page.keyboard.press("Shift+Tab");
    await expect(upload).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(result).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("heading", {
        name: `PDF Summariser v${outcome === "duplicate" ? 2 : 3}`,
        exact: true,
      }),
    ).toBeVisible();
  } else if (outcome === "unknown") {
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "另開版本與發佈", exact: true })).toBeFocused();
  }
}

for (const width of [375, 1280]) {
  for (const outcome of ["success", "duplicate", "refused", "unknown"]) {
    for (const editing of [false, true]) {
      test(`${outcome} version upload ${editing ? "preserves a next file's focus" : "hands waiting focus to the result"} at ${width}px`, async ({
        page,
      }) => {
        await stubPlatform(page);
        await page.setViewportSize({ width, height: 900 });
        let release!: () => void;
        const held = new Promise<void>((resolve) => {
          release = resolve;
        });
        let entered!: () => void;
        const started = new Promise<void>((resolve) => {
          entered = resolve;
        });
        let writes = 0;
        await page.route(`**/skills/${SKILL}/versions`, async (route) => {
          if (route.request().method() === "POST") {
            writes += 1;
            entered();
            await held;
            return route.fulfill({
              status: outcome === "refused" ? 422 : outcome === "unknown" ? 503 : 201,
              json:
                outcome === "refused"
                  ? {
                      errors: [
                        {
                          severity: "error",
                          code: "name-missing",
                          message: "frontmatter 欄位 name 為必填",
                        },
                      ],
                      warnings: [],
                      infos: [],
                    }
                  : outcome === "unknown"
                    ? { error: "service unavailable" }
                    : outcome === "duplicate"
                      ? { ...RECEIPT, version_id: VERSION, version_number: 2, duplicate: true }
                      : RECEIPT,
            });
          }
          return route.fulfill({
            json: {
              versions: [
                ...(writes && outcome === "success"
                  ? [
                      {
                        version_id: NEXT,
                        version_number: 3,
                        content_hash: "sha256:next",
                        created_at: "2026-11-04T00:00:00Z",
                      },
                    ]
                  : []),
                ...SKILL_VERSIONS.versions,
              ],
            },
          });
        });
        try {
          await page.goto(`/skills/${SKILL}/versions/${VERSION}`);
          const input = page.getByLabel("小工具 zip", { exact: true });
          const upload = page.getByRole("button", { name: "上傳成新版本", exact: true });
          await expect(upload).toBeEnabled();
          await input.setInputFiles({
            name: "report.zip",
            mimeType: "application/zip",
            buffer: Buffer.from("first-data"),
          });
          await upload.click();
          await started;
          await expect(page.getByRole("button", { name: "上傳中…", exact: true })).toBeDisabled();
          if (editing) {
            await input.setInputFiles({
              name: "report.zip",
              mimeType: "application/zip",
              buffer: Buffer.from("second-data"),
            });
            await input.focus();
            await expect(input).toBeFocused();
            await expect(input).toBeInViewport();
          }
          const scroll = await page.evaluate(() => scrollY);
          release();
          const success = outcome === "success" || outcome === "duplicate";
          const result = success
            ? page.getByRole("link", {
                name: `開啟 v${outcome === "duplicate" ? 2 : 3} 並繼續驗證`,
                exact: true,
              })
            : page.getByRole("alert", { name: "上傳新版本結果", exact: true });
          await expect(result).toBeVisible();
          await expect(
            page.getByRole("button", {
              name: outcome === "unknown" ? "重新送出上傳" : "上傳成新版本",
              exact: true,
            }),
          ).toBeEnabled();
          expect(writes).toBe(1);
          if (editing) {
            await expect(input).toBeFocused();
            await expect(input).toBeInViewport();
            expect(await page.evaluate(() => scrollY)).toBe(scroll);
            expect(
              await input.evaluate(async (element: HTMLInputElement) => ({
                name: element.files?.[0]?.name,
                content: await element.files?.[0]?.text(),
              })),
            ).toEqual({ name: "report.zip", content: "second-data" });
          } else await verifyWaitingContinuation(page, outcome, result, upload);
          await inspectLayout(page);
          await page.screenshot({
            path: test.info().outputPath("version-upload-continuation.png"),
          });
          expect(writes).toBe(1);
        } finally {
          release();
        }
      });
    }
  }
}

import { expect, test } from "@playwright/test";
import { TEST_CASE, VERSION } from "../src/testing/fixtures/platform";
import AxeBuilder, { auditsAccessibility } from "./axe";
import { stubPlatform } from "./stub";

for (const width of [375, 1280]) {
  for (const editing of [false, true]) {
    test(`an uncertain dataset upload ${editing ? "preserves the next file's focus" : "hands waiting focus to each result"} at ${width}px`, async ({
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
      await page.route(`**/test-cases/${TEST_CASE}/datasets`, async (route) => {
        if (route.request().method() !== "POST") return route.fallback();
        writes += 1;
        if (writes === 1) {
          entered();
          await held;
        }
        return route.fulfill({ status: 503, json: { error: "service unavailable" } });
      });
      try {
        await page.goto(`/lab/test-cases/${TEST_CASE}/datasets?version=${VERSION}`);
        const file = page.getByLabel("選擇檔案", { exact: true });
        const upload = page.getByRole("button", { name: "上傳", exact: true });
        await expect(upload).toBeEnabled();
        await file.setInputFiles({
          name: "report.csv",
          mimeType: "text/csv",
          buffer: Buffer.from("first-data"),
        });
        await upload.click();
        await started;
        await expect(page.getByRole("button", { name: "上傳中…", exact: true })).toBeDisabled();
        if (editing) {
          await file.setInputFiles({
            name: "report.csv",
            mimeType: "text/csv",
            buffer: Buffer.from("second-data"),
          });
          await file.focus();
          await expect(file).toBeFocused();
          await expect(file).toBeInViewport();
        }
        await page.evaluate(
          () =>
            new Promise<void>((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            ),
        );
        const scroll = await page.evaluate(() => scrollY);
        release();
        const result = page.getByRole("region", { name: "上傳結果", exact: true });
        const message = result.getByRole("alert");
        await expect(message).toHaveText(
          "無法確認上傳結果。請先核對下方最新檔案清單，再決定是否重試。",
        );
        await expect(upload).toBeEnabled();
        expect(writes).toBe(1);
        await expect(result).toContainText("送出檔案：report.csv");
        if (editing) {
          await expect(file).toBeFocused();
          expect(await page.evaluate(() => scrollY)).toBe(scroll);
          expect(
            await file.evaluate((input: HTMLInputElement) => ({
              name: input.files?.[0]?.name,
              size: input.files?.[0]?.size,
            })),
          ).toEqual({ name: "report.csv", size: 11 });
        } else {
          await expect(message).toBeFocused();
          await expect(message).toBeInViewport();
          await page.keyboard.press("Tab");
          await expect(
            result.getByRole("button", { name: "重新確認檔案清單", exact: true }),
          ).toBeFocused();
          await upload.click();
          await expect.poll(() => writes).toBe(2);
          await expect(message).toBeFocused();
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        if (auditsAccessibility(test.info())) {
          const report = await new AxeBuilder({ page }).include("main").analyze();
          expect(report.passes.length).toBeGreaterThan(0);
          expect(report.testEngine.version).not.toBe("not run");
          expect(report.violations).toEqual([]);
          expect(report.incomplete).toEqual([]);
        }
        await page.screenshot({ path: test.info().outputPath("dataset-result-focus.png") });
      } finally {
        release();
      }
    });
  }
}

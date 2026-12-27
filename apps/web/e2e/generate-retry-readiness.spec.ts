import { expect, test } from "@playwright/test";
import { ME, SEARCH } from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

const TASK = "把會議記錄整理成待辦清單";
const EDITED_TASK = "改為整理新的訪談記錄與待辦";
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+nv1kAAAAASUVORK5CYII=",
  "base64",
);
const FINDINGS = {
  errors: [{ severity: "error", code: "skill-md-missing", message: "套件根目錄找不到 SKILL.md" }],
  warnings: [],
  infos: [],
};

for (const width of [375, 1280]) {
  test(`generation retry follows current text and diagram readiness at ${width}px`, async ({
    page,
  }) => {
    await stubPlatform(page);
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(() => {
      const control = window as typeof window & {
        diagramReads: string[];
        releaseDiagram?: () => void;
      };
      control.diagramReads = [];
      const read = FileReader.prototype.readAsDataURL;
      FileReader.prototype.readAsDataURL = function (blob: Blob) {
        const name = blob instanceof File ? blob.name : "blob";
        control.diagramReads.push(name);
        if (name === "held.png") control.releaseDiagram = () => read.call(this, blob);
        else read.call(this, blob);
      };
    });
    await page.route("**/me", (route) =>
      route.fulfill({ json: { ...ME, features: { generate_skill: true } } }),
    );
    await page.route(/\/api\/skills\/search(\?|$)/, (route) =>
      route.fulfill({
        json: {
          ...SEARCH,
          query: TASK,
          results: [],
          total: 0,
          no_results: true,
          degraded: false,
          partial_index: false,
        },
      }),
    );
    await page.route("**/skills/generate/allowance", (route) =>
      route.fulfill({ status: 404, json: { error: "not found" } }),
    );
    await page.route("**/skills/generate/failures", (route) =>
      route.fulfill({ json: { failures: [] } }),
    );
    const writes: unknown[] = [];
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/skills/generate", (route) => {
      writes.push(route.request().postDataJSON());
      return route.fulfill({
        status: 422,
        json: writes.length === 1 ? FINDINGS : { ...FINDINGS, attempts: 2 },
      });
    });
    await page.goto(`/?q=${encodeURIComponent(TASK)}`);
    const task = page.locator("#generate-task");
    const submit = page.getByRole("button", { name: "生成一個小工具", exact: true });
    await submit.click();
    const outcome = page.locator('[aria-label="生成結果"]');
    await expect(outcome).toBeFocused();
    await expect(outcome).toContainText("生成嘗試次數尚未確認");
    await expect(outcome).toContainText("套件根目錄找不到 SKILL.md");
    await expect(outcome).not.toContainText("沒有自動重試");
    const retry = outcome.getByRole("button", { name: "使用目前輸入重新生成", exact: true });
    await task.fill("");
    await expect(submit).toBeDisabled();
    await expect(retry).toBeDisabled();
    await expect(page.locator("#generate-retry-blocked")).toHaveText(
      "任務描述與流程圖至少要有一個。",
    );
    await expect(retry).toHaveAttribute("aria-describedby", "generate-retry-blocked");
    await page.getByText("附一張流程圖，或指定要參考的小工具（都是選填）", { exact: true }).click();
    const file = page.locator("#generate-diagram-file");
    await file.setInputFiles({ name: "held.png", mimeType: "image/png", buffer: PNG });
    await expect(file).toBeDisabled();
    await expect(retry).toBeDisabled();
    await expect(submit).toBeDisabled();
    await expect(page.locator("#generate-retry-blocked")).toHaveText(
      "正在讀取流程圖，請等待讀取完成。",
    );
    expect(writes).toEqual([{ task_description: TASK }]);
    await page.evaluate(() =>
      (window as typeof window & { releaseDiagram?: () => void }).releaseDiagram?.(),
    );
    await expect(page.getByText("已選擇 held.png", { exact: false })).toBeVisible();
    await expect(retry).toBeEnabled();
    await file.setInputFiles([]);
    await expect(page.getByText("已選擇 held.png", { exact: false })).toHaveCount(0);
    await expect(retry).toBeDisabled();
    await expect(submit).toBeDisabled();
    await file.setInputFiles({ name: "empty.png", mimeType: "image/png", buffer: Buffer.alloc(0) });
    await expect(page.locator("#generate-diagram-error")).toHaveText("圖片是空檔案，請重新選擇。");
    await expect(file).toHaveAttribute("aria-invalid", "true");
    await task.fill(EDITED_TASK);
    await expect(retry).toBeDisabled();
    await expect(submit).toBeDisabled();
    await page.getByRole("button", { name: "移除流程圖", exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(file).toBeFocused();
    await expect(file).not.toHaveAttribute("aria-invalid");
    await expect(retry).toBeEnabled();
    expect(
      await page.evaluate(
        () => (window as typeof window & { diagramReads: string[] }).diagramReads,
      ),
    ).toEqual(["held.png"]);
    await retry.focus();
    await page.keyboard.press("Enter");
    await expect(outcome).toBeFocused();
    await expect(outcome).toContainText("這次生成嘗試了 2 次，仍未通過檢查。");
    await expect(outcome).not.toContainText("生成嘗試次數尚未確認");
    await expect(task).toHaveValue(EDITED_TASK);
    expect(writes).toEqual([{ task_description: TASK }, { task_description: EDITED_TASK }]);
    expect(errors).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: test.info().outputPath("generation-retry-ready.png") });
  });
}

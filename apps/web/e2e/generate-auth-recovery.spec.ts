import { expect, test } from "@playwright/test";
import { ME, SEARCH } from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

const TASK = "整理會議記錄中的待辦清單";
const DRAFT = "保留這份已修改的會議摘要與追蹤需求";
const PNG_DATA =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+nv1kAAAAASUVORK5CYII=";
const ALLOWANCE = {
  remaining_today: 3,
  remaining_window: 10,
  window_resets_at: "2026-11-20T00:00:00Z",
  limits: { daily: 3, window: 10, window_days: 30 },
};

for (const width of [375, 1280]) {
  for (const status of [401, 500]) {
    test(`generation HTTP ${status} with expired reads keeps one login action and an editable draft at ${width}px`, async ({
      page,
    }) => {
      await stubPlatform(page);
      await page.setViewportSize({ width, height: 900 });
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
      let expired = false;
      const writes: unknown[] = [];
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.route(/\/skills\/generate\/(allowance|failures)$/, (route) =>
        route.fulfill(
          expired
            ? { status: 401, json: { error: "not authenticated" } }
            : {
                json: new URL(route.request().url()).pathname.endsWith("allowance")
                  ? ALLOWANCE
                  : { failures: [] },
              },
        ),
      );
      await page.route("**/skills/generate", (route) => {
        writes.push(route.request().postDataJSON());
        expired = true;
        return route.fulfill({
          status,
          json: { error: status === 401 ? "not authenticated" : "internal error" },
        });
      });
      await page.goto(`/?q=${encodeURIComponent(TASK)}`);
      const task = page.locator("#generate-task");
      await task.fill(DRAFT);
      await page
        .getByText("附一張流程圖，或指定要參考的小工具（都是選填）", { exact: true })
        .click();
      const file = page.locator("#generate-diagram-file");
      await file.setInputFiles({
        name: "draft.png",
        mimeType: "image/png",
        buffer: Buffer.from(PNG_DATA, "base64"),
      });
      await expect(page.getByText("已選擇 draft.png", { exact: false })).toBeVisible();
      await page.getByRole("button", { name: "生成一個小工具", exact: true }).click();
      const outcome = page.locator('[aria-label="生成結果"]');
      await expect(outcome).toBeFocused();
      await expect(page.getByRole("status").filter({ hasText: "需要登入" })).toHaveCount(1);
      const login = page.getByRole("link", { name: "使用 GitHub 登入", exact: true });
      await expect(login).toHaveCount(1);
      const destination = new URL((await login.getAttribute("href"))!, page.url());
      expect(destination.pathname).toBe("/auth/github/login");
      expect(destination.searchParams.get("return_to")).toBe(`/?q=${encodeURIComponent(TASK)}`);
      if (status === 401) await expect(outcome).toContainText("這次生成需要登入。");
      else await expect(outcome).toContainText("生成結果尚未確認");
      await expect(page.locator("main")).not.toContainText("not authenticated");
      await expect(page.locator("main")).not.toContainText("internal error");
      await expect(
        page.getByText("重新登入會重新載入頁面，目前的任務描述、流程圖與參考選擇不會自動保存。", {
          exact: false,
        }),
      ).toBeVisible();
      const select = page.getByRole("button", { name: "選取任務描述以便複製", exact: true });
      await select.focus();
      await page.keyboard.press("Enter");
      await expect(task).toBeFocused();
      await expect(task).toHaveValue(DRAFT);
      expect(
        await task.evaluate((element) => ({
          start: (element as HTMLTextAreaElement).selectionStart,
          end: (element as HTMLTextAreaElement).selectionEnd,
        })),
      ).toEqual({ start: 0, end: DRAFT.length });
      await expect(page.getByText("已選擇 draft.png", { exact: false })).toBeVisible();
      expect(writes).toEqual([
        { task_description: DRAFT, diagram: { media_type: "image/png", data: PNG_DATA } },
      ]);
      expect(errors).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await page.screenshot({ path: test.info().outputPath("generation-auth-draft.png") });
      expired = false;
      await page.reload();
      await expect(task).toHaveValue(TASK);
      expect(await file.inputValue()).toBe("");
      await expect(page.getByText("已選擇 draft.png", { exact: false })).toHaveCount(0);
      await expect(page.getByRole("status").filter({ hasText: "需要登入" })).toHaveCount(0);
      await expect(page.locator("#generate-allowance")).toContainText("今天還能生成 3 次");
      await expect(page.getByText("目前沒有生成失敗紀錄。", { exact: true })).toBeVisible();
      expect(writes).toHaveLength(1);
      expect(errors).toEqual([]);
    });
  }
}

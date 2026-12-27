import AxeBuilder from "./axe";
import { expect, test } from "@playwright/test";
import { platformResponse, TEST_CASE, VERSION } from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

for (const outcome of ["confirmed", "unknown", "malformed", "rejected"] as const) {
  test(`Test Case deletion ${outcome} names its target and keeps a visible result`, async ({
    page,
  }, info) => {
    await stubPlatform(page);
    await page.setViewportSize({ width: 375, height: 900 });
    const draft = platformResponse(`/test-cases/${TEST_CASE}`).body as { name: string };
    expect(draft.name).toBeTruthy();
    let deleted = false;
    let reads = 0;
    const writes: string[] = [];
    let finish!: () => void;
    const held = new Promise<void>((resolve) => {
      finish = resolve;
    });
    page.on("request", (request) => {
      if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) writes.push(request.url());
    });
    await page.route(`**/test-cases/${TEST_CASE}`, async (route) => {
      if (route.request().isNavigationRequest()) return route.fallback();
      if (route.request().method() !== "DELETE") {
        reads++;
        return deleted
          ? route.fulfill({ status: 404, json: { error: "找不到這個測試題" } })
          : route.fulfill({ json: draft });
      }
      await held;
      deleted = outcome !== "rejected";
      return route.fulfill({
        status: outcome === "unknown" ? 503 : outcome === "rejected" ? 403 : 200,
        json:
          outcome === "unknown" || outcome === "rejected"
            ? { error: outcome === "rejected" ? "無法刪除這個測試題" : "unavailable" }
            : {
                deleted: outcome !== "malformed",
                datasets_deleted: 1,
                note: "Test Case 與它上傳的檔案已停止提供；實際儲存清理由平台處理；過去 Run 的快照仍保留 Prompt、驗收條件，以及每個檔案的檔名與內容雜湊。",
              },
      });
    });
    await page.goto(`/lab/test-cases/${TEST_CASE}?version=${VERSION}`);
    const field = page.getByLabel("名稱", { exact: true });
    await field.fill("unsaved deletion draft");
    const danger = page.getByRole("region", { name: "刪除測試題", exact: true });
    await danger.getByRole("button", { name: "刪除整個測試題", exact: true }).click();
    await expect(danger.locator(".confirm-scope")).toContainText(draft.name);
    await expect(danger.locator(".confirm-scope")).toContainText("實際儲存清理由平台處理");
    const confirm = danger.getByRole("button", { name: "確認刪除整個測試題", exact: true });
    await expect(confirm).toBeFocused();
    expect(writes).toEqual([]);
    await page.screenshot({ path: info.outputPath("test-case-delete-confirm-phone.png") });
    await confirm.click();
    try {
      await expect(danger.getByRole("button", { name: "送出中…", exact: true })).toBeDisabled();
      await expect(danger).toContainText(`正在送出或核對「${draft.name}」的刪除結果`);
      expect(writes).toHaveLength(1);
    } finally {
      finish();
    }
    const result = page.getByRole("region", { name: "刪除測試題結果", exact: true });
    await expect(result).toContainText(draft.name);
    await expect(result).toContainText(
      outcome === "confirmed"
        ? "1 個上傳檔案已停止提供"
        : outcome === "rejected"
          ? "無法刪除這個測試題"
          : "刪除結果尚未確認",
    );
    await expect(result).toBeFocused();
    await expect
      .poll(() =>
        result.evaluate((element) => {
          const bounds = element.getBoundingClientRect();
          return (
            bounds.top >= document.querySelector(".app-header")!.getBoundingClientRect().bottom &&
            bounds.bottom <= innerHeight
          );
        }),
      )
      .toBe(true);
    await expect(result).not.toContainText("檔案本體也已移除");
    if (outcome === "confirmed") {
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(`已刪除「${draft.name}」`);
      await expect(result).toContainText("快照與歷史試跑紀錄不受影響");
    } else if (outcome === "rejected") {
      await expect(field).toHaveValue("unsaved deletion draft");
    } else {
      await expect(page.getByRole("alert").filter({ hasText: "找不到這個測試題" })).toBeVisible();
      await expect(result).not.toContainText("已刪除「");
    }
    expect(reads).toBe(outcome === "unknown" || outcome === "malformed" ? 2 : 1);
    expect(writes).toHaveLength(1);
    expect(new URL(writes[0]).pathname).toBe(`/test-cases/${TEST_CASE}`);
    expect(new URL(page.url()).searchParams.get("version")).toBe(VERSION);
    expect((await new AxeBuilder({ page }).include("main").analyze()).violations).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: info.outputPath("test-case-delete-result-phone.png") });
    page.on("dialog", (dialog) => dialog.accept());
    await result.getByRole("link", { name: "回到測試題列表", exact: true }).click();
    await expect(page).toHaveURL(/\/lab\/test-cases(?:\?|$)/);
  });
}

import AxeBuilder from "./axe";
import { expect, test } from "@playwright/test";
import { platformResponse, TEST_CASE, VERSION } from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

for (const outcome of ["confirmed", "unknown", "malformed", "rejected"] as const) {
  test(`dataset deletion ${outcome} keeps its scope, owner and visible result`, async ({
    page,
  }, info) => {
    await stubPlatform(page);
    await page.setViewportSize({ width: 375, height: 900 });
    const stored = platformResponse(`/test-cases/${TEST_CASE}/datasets`).body as {
      datasets: { dataset_id: string; file_name: string; size_bytes: number }[];
      total_bytes: number;
    };
    const file = stored.datasets[0];
    expect(file).toBeDefined();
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
    await page.route(`**/test-cases/${TEST_CASE}/datasets`, (route) => {
      if (route.request().isNavigationRequest()) return route.fallback();
      reads++;
      return route.fulfill({ json: deleted ? { datasets: [], total_bytes: 0 } : stored });
    });
    await page.route(`**/test-cases/${TEST_CASE}/datasets/${file.dataset_id}`, async (route) => {
      expect(route.request().method()).toBe("DELETE");
      await held;
      deleted = outcome !== "rejected";
      return route.fulfill({
        status: outcome === "unknown" ? 503 : outcome === "rejected" ? 403 : 200,
        json:
          outcome === "unknown" || outcome === "rejected"
            ? { error: outcome === "rejected" ? "無法刪除這個檔案" : "internal error" }
            : {
                deleted: outcome !== "malformed",
                dataset_id: file.dataset_id,
                note: "檔案已移除；過去 Run 的快照仍保留它的檔名與內容雜湊，那些 Run 仍可追溯。",
              },
      });
    });
    await page.goto(`/lab/test-cases/${TEST_CASE}?version=${VERSION}`);
    const section = page.getByRole("region", { name: "測試資料", exact: true });
    const name = page.getByLabel("名稱", { exact: true });
    await name.fill("kept while deleting a dataset");
    await expect(section.locator(".file-tree li")).toHaveCount(stored.datasets.length);
    await section.getByRole("button", { name: "刪除這個檔案", exact: true }).first().click();
    await expect(section.locator(".confirm-scope")).toContainText(file.file_name);
    await expect(section.locator(".confirm-scope")).toContainText("實際儲存清理由平台處理");
    const confirm = section.getByRole("button", { name: "確認刪除這個檔案", exact: true });
    await expect(confirm).toBeFocused();
    expect(writes).toEqual([]);
    await page.screenshot({ path: info.outputPath("dataset-delete-confirm-phone.png") });
    await confirm.click();
    try {
      await expect(section.getByRole("button", { name: "送出中…", exact: true })).toBeDisabled();
      expect(writes).toHaveLength(1);
    } finally {
      finish();
    }
    const result = section.locator('[aria-label="刪除檔案結果"]');
    await expect(result).toContainText(
      outcome === "confirmed"
        ? `已刪除「${file.file_name}」`
        : outcome === "rejected"
          ? "無法刪除這個檔案"
          : `「${file.file_name}」的刪除結果尚未確認`,
    );
    await expect(result).toBeFocused();
    await expect(result).toContainText(file.file_name);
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
    await expect(section.locator(".file-tree li")).toHaveCount(
      outcome === "rejected" ? stored.datasets.length : 0,
    );
    await expect(section).not.toContainText("還沒有上傳任何檔案");
    if (outcome !== "rejected") await expect(section).toContainText("目前沒有可用的檔案");
    expect(reads).toBe(outcome === "rejected" ? 1 : 2);
    expect(writes).toHaveLength(1);
    expect(new URL(writes[0]).pathname).toBe(
      `/test-cases/${TEST_CASE}/datasets/${file.dataset_id}`,
    );
    await expect(name).toHaveValue("kept while deleting a dataset");
    expect(new URL(page.url()).searchParams.get("version")).toBe(VERSION);
    expect((await new AxeBuilder({ page }).include("main").analyze()).violations).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: info.outputPath("dataset-delete-result-phone.png") });
  });
}

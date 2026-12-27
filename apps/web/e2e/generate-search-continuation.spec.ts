import { expect, test, type Page } from "@playwright/test";
import { ME, SEARCH, SKILL, VERSION } from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

const TASK = "整理會議記錄中的待辦清單";
const DRAFT = "保留這份已修改的會議摘要與追蹤需求";
const NEXT_TASK = "整理付款紀錄";
const PNG_DATA =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+nv1kAAAAASUVORK5CYII=";
const RECEIPT = {
  skill_id: SKILL,
  version_id: VERSION,
  version_number: 1,
  content_hash: "sha256:skill",
  duplicate: false,
  findings: { errors: [], warnings: [], infos: [] },
  attempts: 1,
  generator_model: "stub",
  generator_prompt_version: "stub/v1",
};

function emptySearch(query: string) {
  return {
    ...SEARCH,
    query,
    results: [],
    total: 0,
    no_results: true,
    filtered_out: false,
    degraded: false,
    partial_index: false,
    truncated: false,
  };
}

async function prepare(page: Page, width: number) {
  await stubPlatform(page);
  await page.setViewportSize({ width, height: 900 });
  await page.route("**/me", (route) =>
    route.fulfill({ json: { ...ME, features: { generate_skill: true } } }),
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
  return { writes, errors };
}

async function searchFor(page: Page, query: string) {
  await page.locator('input[aria-label="任務描述"]').fill(query);
  await page.getByRole("button", { name: "搜尋", exact: true }).click();
  await expect(page.locator("#generate-task")).toHaveValue(query);
}

for (const width of [375, 1280]) {
  for (const phase of ["draft", "pending", "confirmed", "uncertain"] as const) {
    test(`generation ${phase} survives a failed search filter and matching recovery at ${width}px`, async ({
      page,
    }) => {
      const observed = await prepare(page, width);
      let searchState: "empty" | "failed" | "matched" = "empty";
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      await page.route(/\/api\/skills\/search(\?|$)/, (route) => {
        const query = new URL(route.request().url()).searchParams.get("q") ?? "";
        return route.fulfill(
          searchState === "failed"
            ? { status: 503, json: { error: "search unavailable" } }
            : { json: searchState === "matched" ? { ...SEARCH, query } : emptySearch(query) },
        );
      });
      await page.route("**/skills/generate", async (route) => {
        observed.writes.push(route.request().postDataJSON());
        if (phase === "pending") await gate;
        await route.fulfill(
          phase === "uncertain"
            ? { status: 500, json: { error: "internal error" } }
            : { status: 201, json: RECEIPT },
        );
      });
      try {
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
        const result = page.locator('[aria-label="生成結果"]');
        if (phase !== "draft") {
          await page.getByRole("button", { name: "生成一個小工具", exact: true }).click();
          if (phase === "pending")
            await expect(page.getByRole("button", { name: "生成中…", exact: true })).toBeDisabled();
          else
            await expect(result).toContainText(
              phase === "confirmed" ? "已經產生一個小工具" : "生成結果尚未確認",
            );
        }
        searchState = "failed";
        await page.locator(".filter-disclosure > summary").click();
        const filter = page.getByRole("combobox", { name: /是否包含 Script/ });
        await filter.focus();
        await filter.selectOption("yes");
        await expect(page.locator("main")).toContainText("暫時無法讀取搜尋結果");
        await expect(task).toHaveValue(DRAFT);
        expect(await file.evaluate((input: HTMLInputElement) => input.files?.[0]?.name)).toBe(
          "draft.png",
        );
        await expect(page.getByText("已選擇 draft.png", { exact: false })).toBeVisible();
        await expect(page.locator("main")).not.toContainText("沒有夠接近的小工具。");
        await expect(page.locator("main")).toContainText("不代表最新搜尋沒有符合的小工具");
        await expect(filter).toBeFocused();
        if (phase === "pending") {
          release();
          await expect(result).toContainText("已經產生一個小工具");
          await expect(filter).toBeFocused();
        } else if (phase !== "draft") {
          await expect(result).toContainText(
            phase === "confirmed" ? "已經產生一個小工具" : "生成結果尚未確認",
          );
        }
        searchState = "matched";
        const retry = page.getByRole("button", { name: "再試一次", exact: true });
        await retry.focus();
        await page.keyboard.press("Enter");
        await expect(page.locator(".search-results")).toBeVisible();
        await expect(page.locator("main")).not.toContainText("暫時無法讀取搜尋結果");
        await expect(task).toHaveValue(DRAFT);
        await expect(page.getByText("已選擇 draft.png", { exact: false })).toBeVisible();
        expect(await file.evaluate((input: HTMLInputElement) => input.files?.[0]?.name)).toBe(
          "draft.png",
        );
        if (phase !== "draft")
          await expect(result).toContainText(
            phase === "uncertain" ? "生成結果尚未確認" : "已經產生一個小工具",
          );
        expect(observed.writes).toEqual(
          phase === "draft"
            ? []
            : [{ task_description: DRAFT, diagram: { media_type: "image/png", data: PNG_DATA } }],
        );
        expect(observed.errors).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(
          false,
        );
        if (phase === "uncertain") {
          await task.focus();
          await task.scrollIntoViewIfNeeded();
          await page.screenshot({ path: test.info().outputPath("generation-search-recovery.png") });
        }
      } finally {
        release();
      }
    });
  }

  test(`cached search changes isolate generation inputs and late results at ${width}px`, async ({
    page,
  }) => {
    const observed = await prepare(page, width);
    await page.route(/\/api\/skills\/search(\?|$)/, (route) =>
      route.fulfill({
        json: emptySearch(new URL(route.request().url()).searchParams.get("q") ?? ""),
      }),
    );
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/skills/generate", async (route) => {
      observed.writes.push(route.request().postDataJSON());
      await gate;
      await route.fulfill({ status: 201, json: RECEIPT });
    });
    try {
      await page.goto(`/?q=${encodeURIComponent(NEXT_TASK)}`);
      await expect(page.locator("#generate-task")).toHaveValue(NEXT_TASK);
      await searchFor(page, TASK);
      await page.locator("#generate-task").fill(DRAFT);
      await page.getByRole("button", { name: "生成一個小工具", exact: true }).click();
      await expect(page.getByRole("button", { name: "生成中…", exact: true })).toBeDisabled();
      await searchFor(page, NEXT_TASK);
      await expect(page.getByRole("button", { name: "生成一個小工具", exact: true })).toBeEnabled();
      await expect(page.getByText("目前沒有生成失敗紀錄。", { exact: true })).toBeVisible();
      const historyRefresh = page.waitForResponse((response) =>
        response.url().endsWith("/skills/generate/failures"),
      );
      release();
      await historyRefresh;
      await expect(page.getByText("目前沒有生成失敗紀錄。", { exact: true })).toBeVisible();
      await expect(page.locator('[aria-label="生成結果"]')).toHaveCount(0);
      await expect(page.locator("#generate-task")).toHaveValue(NEXT_TASK);
      expect(
        await page
          .locator("#generate-diagram-file")
          .evaluate((input: HTMLInputElement) => input.files?.length),
      ).toBe(0);
      expect(observed.writes).toEqual([{ task_description: DRAFT }]);
      expect(observed.errors).toEqual([]);
    } finally {
      release();
    }
  });
}

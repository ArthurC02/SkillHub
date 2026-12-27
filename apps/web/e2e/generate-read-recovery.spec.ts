import { expect, test, type Page } from "@playwright/test";
import { ME, SEARCH, SKILL, VERSION } from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";
import { setOffline } from "./offline";

const TASK = "把會議記錄整理成可追蹤的待辦清單";
const ALLOWANCE = {
  remaining_today: 7,
  remaining_window: 18,
  window_resets_at: "2026-11-20T00:00:00Z",
  limits: { daily: 10, window: 20, window_days: 30 },
};
const FAILURE = {
  occurred_at: "2026-11-10T00:00:00Z",
  failure: "blocked",
  attempts: 2,
  codes: ["name-invalid"],
};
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

async function prepare(page: Page, width = 375) {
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
  await page.route("**/skills/generate/allowance", (route) => route.fulfill({ json: ALLOWANCE }));
  await page.route("**/skills/generate/failures", (route) =>
    route.fulfill({ json: { failures: [FAILURE] } }),
  );
  const observed = { writes: [] as string[], reads: [] as string[], errors: [] as string[] };
  page.on("pageerror", (error) => observed.errors.push(error.message));
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/skills/generate"))
      (request.method() === "GET" ? observed.reads : observed.writes).push(path);
  });
  await page.route("**/skills/generate", (route) => route.fulfill({ status: 201, json: RECEIPT }));
  return observed;
}

for (const [resource, width, damage] of [
  ["allowance", 375, "503"],
  ["allowance", 375, "malformed"],
  ["allowance", 1280, "503"],
  ["failures", 375, "503"],
  ["failures", 375, "malformed"],
  ["failures", 1280, "503"],
] as const) {
  test(`generation ${resource} hides stale facts after ${damage} and supports a read-only retry at ${width}px`, async ({
    page,
  }) => {
    const observed = await prepare(page, width);
    await page.goto(`/?q=${encodeURIComponent(TASK)}`);
    await expect(page.locator("#generate-allowance")).toContainText("今天還能生成 7 次");
    await expect(page.getByText("最近沒有成功的生成（1 次）", { exact: true })).toBeVisible();
    let phase = "held";
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const path = `/skills/generate/${resource}`;
    await page.route(`**${path}`, async (route) => {
      if (phase === "held") await held;
      if (phase === "failed")
        return damage === "503"
          ? route.fulfill({ status: 503, json: { error: "read unavailable" } })
          : route.fulfill({
              json:
                resource === "allowance"
                  ? { ...ALLOWANCE, remaining_today: -1 }
                  : { failures: [FAILURE, { occurred_at: "invalid" }] },
            });
      return route.fulfill({
        json: resource === "allowance" ? ALLOWANCE : { failures: [FAILURE] },
      });
    });
    try {
      await page.getByRole("button", { name: "生成一個小工具", exact: true }).click();
      const waiting = resource === "allowance" ? "正在讀取生成額度…" : "正在讀取生成失敗紀錄…";
      await expect(page.getByRole("status").filter({ hasText: waiting })).toBeVisible();
      if (resource === "allowance")
        await expect(page.locator("#generate-allowance")).not.toContainText("今天還能生成");
      else
        await expect(page.getByText("最近沒有成功的生成（1 次）", { exact: true })).toHaveCount(0);
      phase = "failed";
      release();
      const scope = page.locator(
        resource === "allowance" ? "#generate-allowance" : "#generate-history",
      );
      const message =
        resource === "allowance" ? "暫時無法讀取生成額度。" : "過去的生成紀錄讀取失敗。";
      await expect(scope).toContainText(message);
      await expect(page.locator('[aria-label="生成結果"]')).toContainText("已經產生一個小工具");
      const reads = observed.reads.filter((read) => read === path).length;
      const retry = scope.getByRole("button", { name: "再試一次", exact: true });
      await retry.focus();
      await setOffline(page, true);
      await page.keyboard.press("Enter");
      await expect(scope).toBeFocused();
      await expect(scope).toContainText(
        resource === "allowance" ? "等待連線以重新讀取生成額度" : "等待連線以重新讀取生成失敗紀錄",
      );
      await expect(scope.getByRole("button", { name: "等待連線…", exact: true })).toBeDisabled();
      expect(observed.reads.filter((read) => read === path)).toHaveLength(reads);
      expect(observed.writes).toEqual(["/skills/generate"]);
      await expect(page.locator("#generate-task")).toHaveValue(TASK);
      phase = "recovered";
      await setOffline(page, false);
      if (resource === "allowance")
        await expect(page.locator("#generate-allowance")).toContainText("今天還能生成 7 次");
      else {
        await expect(page.getByText("最近沒有成功的生成（1 次）", { exact: true })).toBeVisible();
        await expect(scope).toBeFocused();
        await page.keyboard.press("Tab");
        await expect(page.getByText("最近沒有成功的生成（1 次）", { exact: true })).toBeFocused();
      }
      await expect
        .poll(() => observed.reads.filter((read) => read === path).length)
        .toBe(reads + 1);
      expect(observed.writes).toEqual(["/skills/generate"]);
      expect(observed.errors).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await page.screenshot({ path: test.info().outputPath("generation-read-recovered.png") });
    } finally {
      release();
      await setOffline(page, false);
    }
  });
}

test("generation history preserves events with unreadable metadata and identical timestamps", async ({
  page,
}) => {
  const observed = await prepare(page);
  await page.route("**/skills/generate/failures", (route) =>
    route.fulfill({
      json: {
        failures: [
          { ...FAILURE, codes: [null], collision: "true" },
          { occurred_at: FAILURE.occurred_at, failure: "quota", attempts: 0 },
        ],
      },
    }),
  );
  await page.goto(`/?q=${encodeURIComponent(TASK)}`);
  const summary = page.getByText("最近沒有成功的生成（2 次）", { exact: true });
  await summary.click();
  const details = page.locator("details").filter({ has: summary });
  await expect(details.locator("li")).toHaveCount(2);
  await expect(details.locator("li").first()).toContainText("這列紀錄的細節讀不出來");
  await expect(details.locator("li").first()).not.toContainText("試了 0 次");
  await expect(details.locator("li").first()).not.toContainText("同名");
  await expect(details.locator("li").last()).toContainText("額度不足，沒有呼叫模型，也沒有花錢。");
  expect(observed.errors).toEqual([]);
  expect(observed.writes).toEqual([]);
});

test("a generation deployment without allowance has no fabricated ceiling", async ({ page }) => {
  const observed = await prepare(page);
  await page.route("**/skills/generate/allowance", (route) =>
    route.fulfill({ status: 404, json: { error: "not found" } }),
  );
  await page.goto(`/?q=${encodeURIComponent(TASK)}`);
  await expect(page.locator("#generate-allowance")).toHaveText("此部署不適用免費生成額度。");
  await expect(page.locator("#generate-allowance")).not.toContainText("今天還能生成");
  await expect(page.getByRole("button", { name: "生成一個小工具", exact: true })).toBeEnabled();
  expect(observed.writes).toEqual([]);
});

test("two unauthorized generation reads share one login explanation", async ({ page }) => {
  const observed = await prepare(page);
  await page.route(/\/skills\/generate\/(allowance|failures)$/, (route) =>
    route.fulfill({ status: 401, json: { error: "not authenticated" } }),
  );
  await page.goto(`/?q=${encodeURIComponent(TASK)}`);
  await expect(page.getByRole("status").filter({ hasText: "生成資訊需要登入。" })).toHaveCount(1);
  await expect(page.locator("main")).not.toContainText("not authenticated");
  await expect(page.locator("main")).not.toContainText("今天還能生成");
  await expect(page.getByText("最近沒有成功的生成（1 次）", { exact: true })).toHaveCount(0);
  expect(observed.writes).toEqual([]);
});

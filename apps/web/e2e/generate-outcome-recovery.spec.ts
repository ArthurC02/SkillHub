import AxeBuilder from "./axe";
import { expect, test, type Page } from "@playwright/test";
import { ME, SKILL, VERSION } from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

const TASK = "把會議逐字稿整理成可追蹤的待辦清單";
const RECEIPT = {
  skill_id: SKILL,
  version_id: VERSION,
  version_number: 1,
  content_hash: "sha256:skill",
  duplicate: false,
  findings: { errors: [], warnings: [], infos: [] },
  attempts: 2,
  generator_model: "stub",
  generator_prompt_version: "stub/v1",
};

async function prepare(page: Page, width: number) {
  await stubPlatform(page);
  await page.setViewportSize({ width, height: 900 });
  await page.route("**/me", (route) =>
    route.fulfill({ json: { ...ME, features: { generate_skill: true } } }),
  );
  await page.route(/\/api\/skills\/search(\?|$)/, (route) =>
    route.fulfill({
      json: {
        query: TASK,
        results: [],
        total: 0,
        limit: 20,
        truncated: false,
        degraded: false,
        partial_index: false,
        filtered_out: false,
        no_results: true,
      },
    }),
  );
  await page.route("**/skills/generate/allowance", (route) =>
    route.fulfill({
      json: {
        remaining_today: 3,
        remaining_window: 10,
        window_resets_at: "2026-11-20T00:00:00Z",
        limits: { daily: 3, window: 10, window_days: 30 },
      },
    }),
  );
  await page.route("**/skills/generate/failures", (route) =>
    route.fulfill({ json: { failures: [] } }),
  );
  const observed = { writes: [] as unknown[], errors: [] as string[] };
  page.on("pageerror", (error) => observed.errors.push(error.message));
  await page.goto(`/?q=${encodeURIComponent(TASK)}`);
  await expect(page.locator("#generate-task")).toHaveValue(TASK);
  return observed;
}

for (const width of [375, 1280]) {
  for (const damage of ["incomplete success", "server uncertainty", "network interruption"]) {
    test(`generation keeps ${damage} unknown and offers a separate Library check at ${width}px`, async ({
      page,
    }) => {
      const observed = await prepare(page, width);
      let release!: () => void;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route("**/skills/generate", async (route) => {
        observed.writes.push(route.request().postDataJSON());
        await held;
        if (damage === "network interruption") return route.abort("failed");
        return route.fulfill(
          damage === "incomplete success"
            ? { status: 201, json: { version_number: 1 } }
            : {
                status: 502,
                json: {
                  error: "模型服務這一次沒有給出可用的結果。沒有建立任何版本，可以再試一次。",
                  errors: [],
                  warnings: [],
                  infos: [],
                },
              },
        );
      });
      try {
        await page.getByRole("button", { name: "生成一個小工具", exact: true }).click();
        await expect(page.getByRole("button", { name: "生成中…", exact: true })).toBeDisabled();
        await expect(page.locator("#generate-task")).toBeDisabled();
        await expect(
          page.getByRole("status").filter({ hasText: "正在請模型寫這個小工具" }),
        ).toContainText("請先到資產庫核對是否已有新版本");
        await expect(page.locator("main")).not.toContainText("關掉就等於取消");
        release();
        const outcome = page.locator('[aria-label="生成結果"]');
        await expect(outcome).toBeFocused();
        await expect(outcome.getByRole("heading", { name: "生成結果尚未確認" })).toBeVisible();
        await expect(outcome).not.toContainText("沒有建立任何");
        await expect(
          page.getByRole("heading", { name: "已經產生一個小工具，放在你的工作區" }),
        ).toHaveCount(0);
        await expect(page.locator("#generate-task")).toHaveValue(TASK);
        expect(observed.writes).toEqual([{ task_description: TASK }]);
        await page.keyboard.press("Tab");
        const check = outcome.getByRole("link", { name: "另開資產庫核對", exact: true });
        await expect(check).toBeFocused();
        await expect(check).toHaveAttribute("target", "_blank");
        await expect(check).toHaveAttribute("href", "/library");
        await expect(check).toBeInViewport({ ratio: 1 });
        expect(
          await check
            .evaluate((element) => ({
              top: element.getBoundingClientRect().top,
              header: document.querySelector(".app-header")!.getBoundingClientRect().bottom,
            }))
            .then(({ top, header }) => top >= header),
        ).toBe(true);
        expect(observed.errors).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        expect((await new AxeBuilder({ page }).include("main").analyze()).violations).toEqual([]);
        await page.screenshot({
          path: test.info().outputPath("generation-unknown.png"),
          fullPage: true,
        });
      } finally {
        release();
      }
    });
  }

  test(`a complete generation continues to its exact version at ${width}px`, async ({ page }) => {
    const observed = await prepare(page, width);
    await page.route("**/skills/generate", (route) => {
      observed.writes.push(route.request().postDataJSON());
      return route.fulfill({ status: 201, json: RECEIPT });
    });
    await page.getByRole("button", { name: "生成一個小工具", exact: true }).click();
    const outcome = page.locator('[aria-label="生成結果"]');
    await expect(outcome).toBeFocused();
    await expect(outcome).toContainText("這一次生成試了 2 趟才通過驗證。");
    await expect(outcome).not.toContainText("生成結果尚未確認");
    await page.keyboard.press("Tab");
    await expect(outcome.getByRole("link", { name: "先建立測試題再試跑" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(outcome.getByRole("link", { name: "開啟 v1 並繼續驗證" })).toBeFocused();
    await expect(outcome.getByRole("link", { name: "開啟 v1 並繼續驗證" })).toHaveAttribute(
      "href",
      `/skills/${SKILL}/versions/${VERSION}`,
    );
    expect(observed.writes).toEqual([{ task_description: TASK }]);
    expect(observed.errors).toEqual([]);
  });
}

test("a pending import explains how to check its outcome after leaving", async ({ page }) => {
  await stubPlatform(page);
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/skills/import/url", async (route) => {
    await held;
    return route.fulfill({
      status: 201,
      json: {
        shape: "skill",
        skills: [{ ...RECEIPT, path: "" }],
        refused: [],
        excluded_components: [],
      },
    });
  });
  try {
    await page.goto("/workspace/import");
    await page.getByLabel("URL", { exact: true }).fill("https://github.com/example/skill");
    await page.getByRole("button", { name: "開始匯入", exact: true }).click();
    const pending = page.getByRole("status").filter({ hasText: "正在取得套件並進行靜態檢查" });
    await expect(pending).toContainText("請先到資產庫核對是否已有新版本");
    await expect(pending).not.toContainText("關掉等於取消");
  } finally {
    release();
  }
});

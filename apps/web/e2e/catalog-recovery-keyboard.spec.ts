import { expect, test, type Locator, type Page } from "@playwright/test";
import { CATALOG, SEARCH, SKILL, SKILL_B } from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

const selection = `${SKILL},${SKILL_B}`;
const correction = JSON.stringify({
  intent: { input: "PDF", output: null, tools: null, data: null, environment: null },
  keywords: ["PDF"],
});

async function prepare(page: Page, width: number) {
  await stubPlatform(page);
  await page.setViewportSize({ width, height: 900 });
  const errors: string[] = [];
  const writes: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (
      !["GET", "HEAD", "OPTIONS"].includes(request.method()) &&
      !["/api/skills/search", "/api/skills/search/reasons"].includes(path)
    )
      writes.push(path);
  });
  return { errors, writes };
}

async function visibleFocus(link: Locator) {
  await expect(link).toBeFocused();
  await expect(link).toBeInViewport({ ratio: 1 });
  const bounds = await link.evaluate((element) => ({
    top: element.getBoundingClientRect().top,
    header: document.querySelector(".app-header")!.getBoundingClientRect().bottom,
  }));
  expect(bounds.top).toBeGreaterThanOrEqual(bounds.header);
}

async function tabTo(page: Page, link: Locator, reverse = false) {
  for (let step = 0; step < 90; step += 1) {
    await page.keyboard.press(reverse ? "Shift+Tab" : "Tab");
    if (await link.evaluate((element) => element === document.activeElement)) break;
  }
  await visibleFocus(link);
}

async function checkHealth(page: Page, observed: Awaited<ReturnType<typeof prepare>>) {
  expect(observed).toEqual({ errors: [], writes: [] });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page.getByRole("button", { name: "生成一個小工具", exact: true })).toHaveCount(0);
}

function emptySearch(page: Page, degraded: boolean) {
  return page.route(/\/api\/skills\/search(\?|$)/, (route) =>
    route.fulfill({
      json: {
        ...SEARCH,
        results: [],
        total: 0,
        no_results: true,
        filtered_out: false,
        degraded,
        partial_index: false,
      },
    }),
  );
}

for (const width of [375, 1280]) {
  test(`late category counts keep the focused category visible without submitting the draft at ${width}px`, async ({
    page,
  }) => {
    const observed = await prepare(page, width);
    let release!: () => void;
    const counts = new Promise<void>((resolve) => {
      release = resolve;
    });
    const reads: string[] = [];
    await page.route("**/api/skills/catalog?*", async (route) => {
      const url = new URL(route.request().url());
      if (url.searchParams.get("limit") !== "1") return route.fallback();
      const category = url.searchParams.get("category") ?? "all";
      reads.push(category);
      await counts;
      const totals: Record<string, number> = { all: 1248, documents: 500, writing: 400, data: 348 };
      const total = totals[category]!;
      const row = CATALOG.results.find(
        (item) => category === "all" || item.category.value === category,
      )!;
      return route.fulfill({
        json: { ...CATALOG, results: [row], total, limit: 1, truncated: true },
      });
    });
    try {
      await page.goto("/");
      const nav = page.getByRole("navigation", { name: "分類", exact: true });
      const link = nav.getByRole("link", { name: /^資料/ });
      await expect(link).toHaveText("資料（…）");
      await expect.poll(() => reads.length).toBe(4);
      const input = page.getByRole("main").getByLabel("任務描述", { exact: true });
      await input.fill("尚未送出的搜尋草稿");
      await tabTo(page, link);
      release();
      await expect(nav).toHaveAttribute("aria-busy", "false");
      await expect(link).toHaveText("資料（348）");
      await visibleFocus(link);
      const edges = await link.evaluate((element) => {
        const bounds = element.getBoundingClientRect(),
          parent = element.closest("nav")!.getBoundingClientRect();
        return { left: bounds.left - parent.left, right: parent.right - bounds.right };
      });
      expect(edges.left).toBeGreaterThanOrEqual(4);
      expect(edges.right).toBeGreaterThanOrEqual(4);
      await expect(input).toHaveValue("尚未送出的搜尋草稿");
      expect(new URL(page.url()).search).toBe("");
      await page.screenshot({ path: test.info().outputPath("late-category-keyboard.png") });
      await page.keyboard.press("Enter");
      await expect.poll(() => new URL(page.url()).searchParams.get("category")).toBe("data");
      await expect(input).toHaveValue("尚未送出的搜尋草稿");
      expect(new URL(page.url()).searchParams.has("q")).toBe(false);
      await checkHealth(page, observed);
    } finally {
      release();
    }
  });

  for (const degraded of [false, true]) {
    test(`${degraded ? "keyword-only" : "semantic"} empty search can browse or import by keyboard at ${width}px`, async ({
      page,
    }) => {
      const observed = await prepare(page, width);
      await emptySearch(page, degraded);
      const params = new URLSearchParams({ q: "pdf 摘要", category: "data" });
      await page.goto(`/?${params}`);
      const original = page.url();
      const main = page.getByRole("main");
      await expect(main.getByText("沒有夠接近的小工具。", { exact: true })).toBeVisible();
      const browse = main.getByRole("link", { name: "看看目錄裡有什麼", exact: true });
      const ownPackage = main.getByRole("link", { name: "直接匯入它", exact: true });
      await main.getByLabel("任務描述", { exact: true }).focus();
      await tabTo(page, browse);
      await tabTo(page, ownPackage);
      await tabTo(page, browse, true);
      await page.screenshot({ path: test.info().outputPath("empty-search-keyboard.png") });
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL("/");
      await expect(
        main.getByRole("heading", { name: "小工具探索畫廊", exact: true }),
      ).toBeVisible();
      await page.goBack();
      await expect(page).toHaveURL(original);
      await expect(main.getByLabel("任務描述", { exact: true })).toHaveValue("pdf 摘要");
      await main.getByLabel("任務描述", { exact: true }).focus();
      await tabTo(page, ownPackage);
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL("/workspace/import");
      await expect(page.getByRole("button", { name: "開始匯入", exact: true })).toBeEnabled();
      await page.goBack();
      await expect(page).toHaveURL(original);
      await checkHealth(page, observed);
    });
  }

  test(`signed-out empty search keeps catalog and sign-in reachable by keyboard at ${width}px`, async ({
    page,
  }) => {
    const observed = await prepare(page, width);
    await page.route("**/me", (route) =>
      route.fulfill({ status: 401, json: { error: "unauthorized" } }),
    );
    await emptySearch(page, true);
    await page.goto("/?q=pdf&category=data");
    const main = page.getByRole("main");
    const browse = main.getByRole("link", { name: "看看目錄裡有什麼", exact: true });
    const signIn = main.getByRole("link", { name: "使用 GitHub 登入", exact: true });
    await expect(signIn).toBeVisible();
    await main.getByLabel("任務描述", { exact: true }).focus();
    await tabTo(page, browse);
    await tabTo(page, signIn);
    const target = new URL((await signIn.getAttribute("href"))!, page.url());
    expect(target.pathname).toBe("/auth/github/login");
    expect(target.searchParams.get("return_to")).toBe("/?q=pdf&category=data");
    await expect(main.getByRole("link", { name: "直接匯入它", exact: true })).toHaveCount(0);
    await tabTo(page, browse, true);
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL("/");
    await checkHealth(page, observed);
  });

  test(`empty catalog can start package import by keyboard at ${width}px`, async ({ page }) => {
    const observed = await prepare(page, width);
    await page.route("**/api/skills/catalog?*", (route) =>
      route.fulfill({ json: { results: [], total: 0, limit: 100, truncated: false } }),
    );
    await page.goto("/");
    await expect(page.getByText("目錄裡還沒有任何東西。", { exact: true })).toBeVisible();
    const link = page.getByRole("link", { name: "匯入小工具", exact: true });
    await page.getByRole("main").getByLabel("任務描述", { exact: true }).focus();
    await tabTo(page, link);
    await page.keyboard.press("Tab");
    await tabTo(page, link, true);
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL("/workspace/import");
    await expect(page.getByRole("button", { name: "開始匯入", exact: true })).toBeEnabled();
    await page.goBack();
    await expect(page.getByText("目錄裡還沒有任何東西。", { exact: true })).toBeVisible();
    await checkHealth(page, observed);
  });

  test(`populated catalog can open the library intake by keyboard at ${width}px`, async ({
    page,
  }) => {
    const observed = await prepare(page, width);
    await page.goto("/");
    const link = page.getByRole("link", { name: "前往資產庫匯入或建立", exact: true });
    await expect(link).toBeVisible();
    await page.getByRole("main").getByLabel("任務描述", { exact: true }).focus();
    await tabTo(page, link);
    await page.keyboard.press("Tab");
    await tabTo(page, link, true);
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL("/library#create");
    await expect(page.locator("#create")).toBeInViewport();
    await page.goBack();
    await expect(page).toHaveURL("/");
    await checkHealth(page, observed);
  });

  for (const surface of ["catalog", "search"]) {
    test(`${surface} category navigation retains the task and selections by keyboard at ${width}px`, async ({
      page,
    }) => {
      const observed = await prepare(page, width);
      const searches: { method: string; category: unknown; body: unknown }[] = [];
      await page.route(/\/api\/skills\/search(\?|$)/, (route) => {
        const request = route.request();
        const body = request.postDataJSON();
        searches.push({ method: request.method(), category: body.filters.category, body });
        return route.fulfill({ json: SEARCH });
      });
      const params = new URLSearchParams({ script: "yes", compare: selection });
      if (surface === "search") {
        params.set("q", "pdf 摘要");
        params.set("correction", correction);
      }
      await page.goto(`/?${params}`);
      const categories = page.getByRole("navigation", { name: "分類", exact: true });
      await expect(categories.getByRole("link")).toHaveCount(4);
      for (const [label, category] of [
        ["文件（1）", "documents"],
        ["寫作（1）", "writing"],
        ["資料（1）", "data"],
        ["全部（3）", null],
      ] as const) {
        const link = categories.getByRole("link", { name: label, exact: true });
        await page.getByRole("main").getByLabel("任務描述", { exact: true }).focus();
        await tabTo(page, link);
        await page.keyboard.press("Tab");
        await tabTo(page, link, true);
        const edges = await link.evaluate((element) => {
          const bounds = element.getBoundingClientRect();
          const parent = element.closest("nav")!.getBoundingClientRect();
          return {
            left: bounds.left - parent.left,
            right: parent.right - bounds.right,
            top: bounds.top - parent.top,
            bottom: parent.bottom - bounds.bottom,
          };
        });
        if (width === 375)
          for (const space of Object.values(edges)) expect(space).toBeGreaterThanOrEqual(4);
        await page.keyboard.press("Enter");
        await expect.poll(() => new URL(page.url()).searchParams.get("category")).toBe(category);
        const current = new URL(page.url()).searchParams;
        expect(current.get("q")).toBe(surface === "search" ? "pdf 摘要" : null);
        expect(current.has("correction")).toBe(surface === "search");
        expect(current.get("script")).toBe("yes");
        expect(current.get("compare")).toBe(selection);
        if (surface === "search") {
          await expect.poll(() => searches.at(-1)?.category).toBe(category ?? undefined);
          expect(searches.at(-1)).toEqual({
            method: "POST",
            category: category ?? undefined,
            body: {
              query: "pdf 摘要",
              ...JSON.parse(correction),
              filters: { script: "yes", ...(category ? { category } : {}) },
              limit: 20,
            },
          });
        }
      }
      await checkHealth(page, observed);
    });

    for (const count of [1, 2]) {
      test(`${surface} can ${count === 1 ? "clear one hidden selection" : "compare and clear two selections"} by keyboard at ${width}px`, async ({
        page,
      }) => {
        const observed = await prepare(page, width);
        const params = new URLSearchParams({
          compare: count === 1 ? SKILL : selection,
          category: "data",
        });
        if (surface === "search") {
          await emptySearch(page, true);
          params.set("q", "pdf 摘要");
        }
        await page.goto(`/?${params}`);
        const main = page.getByRole("main");
        const original = page.url();
        const clear = main.getByRole("link", { name: "清除比較選擇", exact: true });
        await expect(clear).toBeVisible();
        await main.getByLabel("任務描述", { exact: true }).focus();
        if (count === 2) {
          const compare = main.getByRole("link", { name: "並排比較這 2 個小工具", exact: true });
          await tabTo(page, compare);
          await tabTo(page, clear);
          await tabTo(page, compare, true);
          await page.keyboard.press("Enter");
          await expect.poll(() => new URL(page.url()).pathname).toBe("/compare");
          expect(new URL(page.url()).searchParams.get("ids")).toBe(selection);
          await expect(page.getByRole("table", { name: /並排比較/ })).toBeVisible();
          await page.goBack();
          await expect(page).toHaveURL(original);
          await main.getByLabel("任務描述", { exact: true }).focus();
        } else {
          await expect(
            main.getByText("再選 1 個小工具，即可並排比較靜態資料。", { exact: true }),
          ).toBeVisible();
          await expect(main.getByRole("link", { name: /並排比較這/ })).toHaveCount(0);
        }
        await tabTo(page, clear);
        await page.keyboard.press("Tab");
        await tabTo(page, clear, true);
        await page.keyboard.press("Enter");
        await expect(page.locator(".compare-bar")).toHaveCount(0);
        const current = new URL(page.url()).searchParams;
        expect(current.has("compare")).toBe(false);
        expect(current.get("category")).toBe("data");
        expect(current.get("q")).toBe(surface === "search" ? "pdf 摘要" : null);
        await checkHealth(page, observed);
      });
    }
  }
}

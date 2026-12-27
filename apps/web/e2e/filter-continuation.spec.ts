import { expect, test, type Locator, type Page } from "@playwright/test";
import { SEARCH, SKILL, SKILL_B } from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

const correction = {
  intent: { input: "PDF", output: null, tools: null, data: null, environment: null },
  keywords: ["PDF"],
};
const selection = `${SKILL},${SKILL_B}`;
const changes = [
  [4, "category", "data"],
  [3, "tier", "curated"],
  [0, "script", "yes"],
  [1, "validation", "passed"],
  [2, "agent", "native"],
  [4, "category", ""],
] as const;

async function prepare(page: Page) {
  await stubPlatform(page);
  await page.setViewportSize({ width: 375, height: 900 });
  const errors: string[] = [],
    writes: string[] = [],
    searches: unknown[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === "/api/skills/search") {
      const body = request.method() === "POST" ? request.postDataJSON() : null;
      if (body) searches.push(body);
      return route.fulfill({
        json: {
          ...SEARCH,
          results: [],
          total: 0,
          no_results: true,
          reason_query: "",
          interpretation: {
            status: body ? "corrected" : "analyzed",
            ...correction,
            filters: body?.filters ?? {},
          },
        },
      });
    }
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) {
      writes.push(url.pathname);
      return route.fulfill({ status: 405, json: { error: "unexpected fixture write" } });
    }
    return route.fallback();
  });
  return { errors, writes, searches };
}

async function visibleFocus(target: Locator) {
  await expect(target).toBeFocused();
  await expect(target).toBeInViewport({ ratio: 1 });
  const bounds = await target.evaluate((element) => ({
    top: element.getBoundingClientRect().top,
    header: document.querySelector(".app-header")!.getBoundingClientRect().bottom,
  }));
  expect(bounds.top).toBeGreaterThanOrEqual(bounds.header);
}

async function changeFilter(page: Page, target: Locator, value: string, search: boolean) {
  await target.focus();
  await visibleFocus(target);
  const response = page.waitForResponse((item) => {
    const url = new URL(item.url());
    return search
      ? url.pathname === "/api/skills/search"
      : url.pathname === "/api/skills/catalog" && url.searchParams.get("limit") === "100";
  });
  await target.selectOption(value);
  await response;
  await expect(target).toHaveValue(value);
  await expect(page.getByRole("status").filter({ hasText: "搜尋中…" })).toHaveCount(0);
  await visibleFocus(target);
  await page.keyboard.press("Tab");
  await expect(target).not.toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await visibleFocus(target);
}

for (const surface of ["catalog", "search"]) {
  test(`${surface} filter changes stay visible and keep the task, draft and selections on a phone`, async ({
    page,
  }) => {
    const observed = await prepare(page);
    const params = new URLSearchParams({ compare: selection });
    if (surface === "search") params.set("q", "pdf 摘要");
    await page.goto(`/?${params}`);
    const draft = page.getByRole("main").getByLabel("任務描述", { exact: true });
    await draft.fill("尚未送出的搜尋草稿");
    const disclosure = page.locator(".filter-disclosure");
    await disclosure.locator("summary").click();
    const controls = disclosure.locator("select:not(:disabled)");
    await expect(controls).toHaveCount(5);
    const filters: Record<string, string> = {};
    for (const [index, key, value] of changes) {
      const before = observed.searches.length;
      await changeFilter(page, controls.nth(index), value, surface === "search");
      if (value) filters[key] = value;
      else delete filters[key];
      const current = new URL(page.url()).searchParams;
      expect(current.get(key)).toBe(value || null);
      expect(current.get("q")).toBe(surface === "search" ? "pdf 摘要" : null);
      expect(current.get("compare")).toBe(selection);
      await expect(draft).toHaveValue("尚未送出的搜尋草稿");
      if (surface === "search") {
        expect(current.has("correction")).toBe(true);
        expect(observed.searches).toHaveLength(before + 1);
        expect(observed.searches.at(-1)).toEqual({
          query: "pdf 摘要",
          ...correction,
          filters,
          limit: 20,
        });
      } else {
        expect(current.has("correction")).toBe(false);
        expect(observed.searches).toEqual([]);
      }
    }
    expect(observed.errors).toEqual([]);
    expect(observed.writes).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: test.info().outputPath("filter-continuation-phone.png") });
  });
}

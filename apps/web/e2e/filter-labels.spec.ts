import { expect, test, type Locator, type Page } from "@playwright/test";
import { SEARCH } from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

const labels = [
  "是否包含 Script",
  "驗證狀態",
  "Agent 相容（實測）",
  "來源層級",
  "類別",
  "需要 MCP",
];
const changes = [
  ["script", "yes"],
  ["validation", "passed"],
  ["agent", "native"],
  ["tier", "curated"],
  ["category", "documents"],
] as const;

async function prepare(page: Page, width: number, height: number, searching: boolean) {
  await stubPlatform(page);
  await page.setViewportSize({ width, height });
  const searches: unknown[] = [],
    writes: string[] = [],
    errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.route("**/api/**", (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname;
    if (path === "/api/skills/search") {
      const body = request.method() === "POST" ? request.postDataJSON() : null;
      if (body) searches.push(body);
      return route.fulfill({
        json: {
          ...SEARCH,
          query: "PDF 摘要",
          reason_query: "",
          interpretation: {
            status: body ? "corrected" : "analyzed",
            intent: body?.intent ?? {
              input: "PDF",
              output: null,
              tools: null,
              data: null,
              environment: null,
            },
            keywords: body?.keywords ?? ["PDF"],
            filters: body?.filters ?? {},
          },
        },
      });
    }
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) {
      writes.push(path);
      return route.fulfill({ status: 405, json: { error: "unexpected fixture write" } });
    }
    return route.fallback();
  });
  await page.goto(searching ? "/?q=PDF%20%E6%91%98%E8%A6%81" : "/");
  const draft = page.getByRole("main").getByLabel("任務描述", { exact: true });
  await draft.click();
  await draft.fill("尚未送出的任務草稿");
  await page.locator(".filter-disclosure > summary").click();
  return { searches, writes, errors, draft };
}

async function visibleFocus(target: Locator) {
  await expect(target).toBeFocused();
  await expect(target).toBeInViewport({ ratio: 1 });
  await target.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
  );
  const bounds = await target.evaluate((element) => {
    const name = (element as HTMLSelectElement).labels![0].firstChild!;
    const range = document.createRange();
    range.selectNodeContents(name);
    const label = range.getBoundingClientRect();
    return {
      top: element.getBoundingClientRect().top,
      header: document.querySelector(".app-header")!.getBoundingClientRect().bottom,
      labelTop: label.top,
      labelBottom: label.bottom,
      height: innerHeight,
      labelText: name.textContent?.trim(),
    };
  });
  expect(bounds.top).toBeGreaterThanOrEqual(bounds.header);
  expect(labels).toContain(bounds.labelText);
  expect(bounds.labelTop, "The filter label must clear the header").toBeGreaterThanOrEqual(
    bounds.header,
  );
  expect(bounds.labelBottom, "The filter label must fit the viewport").toBeLessThanOrEqual(
    bounds.height,
  );
}

async function choose(page: Page, target: Locator, value: string, searching: boolean) {
  await target.focus();
  const response = page.waitForResponse((item) => {
    const url = new URL(item.url());
    return searching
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

async function checkDescriptions(page: Page) {
  await expect(
    page.getByRole("combobox", { name: "來源層級", exact: true }),
  ).toHaveAccessibleDescription(/目前這一版沒有帶著人工審查結論/);
  await expect(
    page.getByRole("combobox", { name: "類別", exact: true }),
  ).toHaveAccessibleDescription(/使用者自己匯入的小工具目前還沒有類別/);
  const unavailable = page.getByRole("combobox", { name: "需要 MCP", exact: true });
  await expect(unavailable).toBeDisabled();
  await expect(unavailable).toHaveAccessibleDescription(/平台沒有這項資料可以篩/);
  for (const id of ["tier", "category", "mcp"])
    await expect(page.locator(`#filter-why-${id}`)).toBeVisible();
}

for (const [width, height] of [
  [320, 568],
  [375, 900],
  [1280, 900],
]) {
  for (const surface of ["catalog", "search"]) {
    test(`${surface} filters have concise names, retain their explanations and work by those names at ${width}px`, async ({
      page,
    }) => {
      const searching = surface === "search";
      const observed = await prepare(page, width, height, searching);
      const controls = page.locator(".filter-disclosure select");
      await expect(controls).toHaveCount(6);
      for (const [index, label] of labels.entries()) {
        await expect(controls.nth(index)).toHaveAccessibleName(label);
        await expect(page.getByRole("combobox", { name: label, exact: true })).toHaveCount(1);
      }
      await checkDescriptions(page);
      const filters: Record<string, string> = {};
      for (const [index, [key, value]] of changes.entries()) {
        const target = page.getByRole("combobox", { name: labels[index], exact: true });
        await choose(page, target, value, searching);
        filters[key] = value;
        await expect(target).toHaveAccessibleName(labels[index]);
        expect(new URL(page.url()).searchParams.get(key)).toBe(value);
        expect(new URL(page.url()).searchParams.get("q")).toBe(searching ? "PDF 摘要" : null);
        await expect(observed.draft).toHaveValue("尚未送出的任務草稿");
        if (searching) {
          expect(observed.searches).toHaveLength(index + 1);
          expect(observed.searches.at(-1)).toEqual({
            query: "PDF 摘要",
            intent: { input: "PDF", output: null, tools: null, data: null, environment: null },
            keywords: ["PDF"],
            filters,
            limit: 20,
          });
        } else expect(observed.searches).toEqual([]);
      }
      await checkDescriptions(page);
      expect(observed.writes).toEqual([]);
      expect(observed.errors).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
      await page.screenshot({ path: test.info().outputPath("filter-names-and-explanations.png") });
    });
  }
}

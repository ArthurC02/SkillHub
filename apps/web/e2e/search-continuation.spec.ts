import { expect, test, type Locator, type Page } from "@playwright/test";
import type { SearchCorrection, SearchFilters } from "../src/core/api/types";
import { SEARCH, SKILL, SKILL_B } from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

type SearchBody = SearchCorrection & { query: string; filters: SearchFilters; limit: number };
type SearchMode = "results" | "empty" | "legacy" | "filtered" | "error";
type SearchAction = "apply" | "discard" | "clear";
const intent = { input: "PDF", output: null, tools: null, data: null, environment: null };
const selection = `${SKILL},${SKILL_B}`;

function response(body: SearchBody | null, mode: SearchMode) {
  const filters = body?.filters ?? { category: "data", script: "yes" };
  const filtered = mode === "filtered" && Boolean(filters.category);
  const empty = filtered || mode === "empty";
  return {
    ...SEARCH,
    query: "pdf 摘要",
    results: empty ? [] : SEARCH.results,
    total: empty ? 0 : SEARCH.results.length,
    no_results: mode === "empty",
    filtered_out: filtered,
    reason_query: "",
    interpretation:
      body && mode === "legacy"
        ? undefined
        : {
            status: body ? "corrected" : "analyzed",
            intent: body?.intent ?? intent,
            keywords: body?.keywords ?? ["PDF"],
            filters,
          },
  };
}

async function prepare(page: Page, width: number, height: number, mode: SearchMode = "results") {
  await stubPlatform(page);
  await page.setViewportSize({ width, height });
  const requests: SearchBody[] = [],
    errors: string[] = [],
    writes: string[] = [];
  let release!: () => void, received!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const entered = new Promise<void>((resolve) => {
    received = resolve;
  });
  let holdNext = false;
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.route("**/api/**", async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname;
    if (path === "/api/skills/search") {
      const body: SearchBody | null = request.method() === "POST" ? request.postDataJSON() : null;
      if (body) requests.push(body);
      if (body && holdNext) {
        holdNext = false;
        received();
        await gate;
      }
      return body && mode === "error"
        ? route.fulfill({ status: 503, json: { error: "service unavailable" } })
        : route.fulfill({ json: response(body, mode) });
    }
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) {
      writes.push(path);
      return route.fulfill({ status: 405, json: { error: "unexpected fixture write" } });
    }
    return route.fallback();
  });
  await page.goto(
    `/?${new URLSearchParams({ q: "pdf 摘要", category: "data", script: "yes", compare: selection })}`,
  );
  const region = page.getByRole("region", { name: "搜尋理解", exact: true });
  await expect(region).toBeVisible();
  return {
    region,
    requests,
    errors,
    writes,
    entered,
    hold: () => {
      holdNext = true;
    },
    release,
  };
}

async function correct(page: Page, region: Locator, action: SearchAction) {
  if (action === "clear") {
    await page.getByRole("button", { name: "清除所有篩選", exact: true }).click();
  } else if (action === "discard") {
    await region.getByRole("button", { name: "捨棄理解與篩選，以原句搜尋", exact: true }).click();
  } else {
    await region.getByRole("button", { name: "修正搜尋理解", exact: true }).click();
    await region.getByLabel("輸入", { exact: true }).fill("CSV");
    await region.getByRole("button", { name: "套用修正並搜尋", exact: true }).click();
  }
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

function checkContext(page: Page, observed: Awaited<ReturnType<typeof prepare>>) {
  expect(new URL(page.url()).searchParams.get("q")).toBe("pdf 摘要");
  expect(new URL(page.url()).searchParams.get("compare")).toBe(selection);
  expect(observed.requests).toHaveLength(1);
  expect(observed.requests[0].query).toBe("pdf 摘要");
  expect(observed.errors).toEqual([]);
  expect(observed.writes).toEqual([]);
}

for (const [width, height] of [
  [320, 568],
  [375, 900],
  [1280, 900],
]) {
  for (const action of ["apply", "discard", "clear"] as const) {
    test(`${action} search correction confirms its result and resumes keyboard use at ${width}px`, async ({
      page,
    }) => {
      const observed = await prepare(
        page,
        width,
        height,
        action === "clear" ? "filtered" : "results",
      );
      await correct(page, observed.region, action);
      const heading = observed.region.getByRole("heading", {
        name: "你修正的搜尋理解",
        exact: true,
      });
      await visibleFocus(heading);
      await page.keyboard.press("Tab");
      await expect(
        observed.region.getByRole("button", { name: "修正搜尋理解", exact: true }),
      ).toBeFocused();
      if (action !== "clear") {
        await correct(page, observed.region, action);
        await visibleFocus(heading);
      }
      checkContext(page, observed);
      expect(observed.requests[0]).toEqual({
        query: "pdf 摘要",
        intent:
          action === "discard"
            ? { ...intent, input: null }
            : { ...intent, input: action === "apply" ? "CSV" : "PDF" },
        keywords: action === "discard" ? [] : ["PDF"],
        filters: action === "apply" ? { category: "data", script: "yes" } : {},
        limit: 20,
      });
      await page.screenshot({ path: test.info().outputPath("corrected-search-continuation.png") });
    });
  }

  test(`empty corrected search keeps its catalog recovery reachable at ${width}px`, async ({
    page,
  }) => {
    const observed = await prepare(page, width, height, "empty");
    await correct(page, observed.region, "apply");
    await visibleFocus(
      observed.region.getByRole("heading", { name: "你修正的搜尋理解", exact: true }),
    );
    for (let step = 0; step < 3; step++) await page.keyboard.press("Tab");
    await visibleFocus(page.getByRole("link", { name: "看看目錄裡有什麼", exact: true }));
    checkContext(page, observed);
  });

  test(`a correction response without interpretation resumes from the query at ${width}px`, async ({
    page,
  }) => {
    const observed = await prepare(page, width, height, "legacy");
    await correct(page, observed.region, "apply");
    await expect(observed.region).toHaveCount(0);
    await visibleFocus(page.locator(".home > p").filter({ hasText: "查詢：" }));
    checkContext(page, observed);
  });

  for (const mode of ["results", "error"] as const) {
    test(`late corrected ${mode} preserves a newer query draft and focus at ${width}px`, async ({
      page,
    }) => {
      const observed = await prepare(page, width, height, mode);
      try {
        observed.hold();
        await correct(page, observed.region, "apply");
        await observed.entered;
        const draft = page.getByRole("main").getByLabel("任務描述", { exact: true });
        await draft.click();
        await draft.fill("新的未送出任務");
        await visibleFocus(draft);
        observed.release();
        if (mode === "results") {
          await expect(
            observed.region.getByRole("heading", { name: "你修正的搜尋理解", exact: true }),
          ).toBeVisible();
        } else {
          await expect(page.getByRole("alert")).toContainText("暫時無法讀取搜尋結果");
          await expect(observed.region).toHaveCount(0);
        }
        await visibleFocus(draft);
        await expect(draft).toHaveValue("新的未送出任務");
        checkContext(page, observed);
      } finally {
        observed.release();
      }
    });
  }
}

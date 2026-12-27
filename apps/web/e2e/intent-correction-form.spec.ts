import { expect, test, type Locator, type Page } from "@playwright/test";
import { emptySearchIntent } from "../src/core/api/searchIntent";
import type { SearchCorrection, SearchFilters } from "../src/core/api/types";
import { stubPlatform } from "./stub";

const ORIGINAL = "PDF 轉 CSV，使用 Python 處理 ledger，環境 offline";
const LABELS = ["輸入", "輸出", "工具", "資料", "環境"];
type SearchBody = SearchCorrection & { query: string; filters: SearchFilters; limit: number };

async function start(page: Page, width: number) {
  await stubPlatform(page);
  await page.setViewportSize({ width, height: 900 });
  const requests: SearchBody[] = [],
    writes: string[] = [],
    errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method()) && path !== "/api/skills/search")
      writes.push(path);
  });
  await page.route(/\/api\/skills\/search(\?|$)/, (route) => {
    const request = route.request();
    const body: SearchBody =
      request.method() === "POST"
        ? request.postDataJSON()
        : {
            query: ORIGINAL,
            intent: { ...emptySearchIntent(), input: "PDF" },
            keywords: ["PDF"],
            filters: { category: "documents", script: "yes" },
            limit: 20,
          };
    if (request.method() === "POST") requests.push(body);
    return route.fulfill({
      json: {
        query: body.query,
        interpretation: {
          status: request.method() === "POST" ? "corrected" : "analyzed",
          intent: body.intent,
          keywords: body.keywords,
          filters: body.filters,
        },
        results: [],
        total: 0,
        limit: 20,
        truncated: false,
        degraded: false,
        partial_index: false,
        no_results: true,
        filtered_out: false,
      },
    });
  });
  await page.goto(
    `/?${new URLSearchParams({ q: ORIGINAL, category: "documents", script: "yes" })}`,
  );
  const region = page.getByRole("region", { name: "搜尋理解", exact: true });
  await region.getByRole("button", { name: "修正搜尋理解", exact: true }).click();
  return { region, requests, writes, errors };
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

async function accepted(page: Page, observed: Awaited<ReturnType<typeof start>>) {
  await expect(
    observed.region.getByRole("heading", { name: "你修正的搜尋理解", exact: true }),
  ).toBeVisible();
  expect(observed.requests).toHaveLength(1);
  expect(observed.requests[0].query).toBe(ORIGINAL);
  expect(observed.requests[0].filters).toEqual({ category: "documents", script: "yes" });
  expect(new URL(page.url()).searchParams.get("q")).toBe(ORIGINAL);
  await expect(page.getByRole("main").getByLabel("任務描述", { exact: true })).toHaveValue(
    ORIGINAL,
  );
  expect(observed.errors).toEqual([]);
  expect(observed.writes).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

type RefusalKind = "field" | "field click" | "keyword count" | "keyword length" | "combined";

async function invalidDraft(page: Page, region: Locator, kind: RefusalKind) {
  for (const label of LABELS) await region.getByLabel(label, { exact: true }).fill("");
  const input = region.getByLabel("輸入", { exact: true }),
    output = region.getByLabel("輸出", { exact: true });
  const keywords = region.locator("textarea");
  await keywords.fill("");
  const submit = region.getByRole("button", { name: "套用修正並搜尋", exact: true });
  const fieldIssue = kind === "field" || kind === "field click";
  if (fieldIssue) {
    await input.fill("文".repeat(2001));
    if (kind === "field click") await submit.click();
    else await input.press("Enter");
  }
  if (kind === "keyword count" || kind === "keyword length") {
    await keywords.fill(
      kind === "keyword count" ? "a\nb\nc\nd\ne\nf\ng\nh\ni" : "first\n" + "😀".repeat(129),
    );
    await page.keyboard.press("Tab");
    await expect(submit).toBeFocused();
    await page.keyboard.press("Enter");
  }
  if (kind === "combined") {
    await input.fill("文".repeat(1000));
    await output.fill("字".repeat(1000));
    await output.press("Enter");
  }
  return { input, output, keywords, submit, fieldIssue };
}

for (const width of [375, 1280]) {
  for (const [name, value] of [
    ["empty", ""],
    ["spaces", "   "],
    ["Unicode blank", "\u00a0\u3000"],
  ]) {
    test(`all intent fields accept ${name} as unmentioned and preserve the task at ${width}px`, async ({
      page,
    }) => {
      const observed = await start(page, width);
      for (const label of LABELS)
        await observed.region.getByLabel(label, { exact: true }).fill(value);
      await observed.region.getByRole("button", { name: "套用修正並搜尋", exact: true }).click();
      await accepted(page, observed);
      expect(observed.requests[0].intent).toEqual({
        input: null,
        output: null,
        tools: null,
        data: null,
        environment: null,
      });
      expect(observed.requests[0].keywords).toEqual(["PDF"]);
    });
  }

  test(`meaningful intent whitespace is preserved exactly at ${width}px`, async ({ page }) => {
    const observed = await start(page, width);
    for (const [index, value] of [
      "  PDF  ",
      "  CSV  ",
      "  Python  ",
      "  ledger  ",
      "  offline  ",
    ].entries())
      await observed.region.getByLabel(LABELS[index], { exact: true }).fill(value);
    await observed.region.getByRole("button", { name: "套用修正並搜尋", exact: true }).click();
    await accepted(page, observed);
    expect(observed.requests[0].intent).toEqual({
      input: "  PDF  ",
      output: "  CSV  ",
      tools: "  Python  ",
      data: "  ledger  ",
      environment: "  offline  ",
    });
  });

  for (const kind of [
    "field",
    "field click",
    "keyword count",
    "keyword length",
    "combined",
  ] as const) {
    test(`${kind} refusal identifies the editable input and accepts its exact limit at ${width}px`, async ({
      page,
    }) => {
      const observed = await start(page, width),
        { region } = observed;
      const { input, output, keywords, submit, fieldIssue } = await invalidDraft(
        page,
        region,
        kind,
      );
      const alert = region.getByRole("alert");
      await expect(alert).toContainText(
        fieldIssue
          ? "「輸入」"
          : kind === "keyword count"
            ? "目前 9 組"
            : kind === "keyword length"
              ? "第 2 組"
              : "目前 2001 字",
      );
      await expect(alert).toBeInViewport({ ratio: 1 });
      const target = fieldIssue ? input : kind === "combined" ? alert : keywords;
      await visibleFocus(target);
      if (kind !== "combined") {
        await expect(target).toHaveAttribute("aria-invalid", "true");
        await expect(target).toHaveAccessibleDescription(await alert.innerText());
      } else {
        await expect(region.locator("form")).toHaveAccessibleDescription(await alert.innerText());
        await expect(region.locator('[aria-invalid="true"]')).toHaveCount(0);
      }
      expect(observed.requests).toHaveLength(0);
      await page.screenshot({ path: test.info().outputPath("correction-refusal.png") });
      if (fieldIssue) await input.fill("文".repeat(2000));
      if (kind === "keyword count") await keywords.fill("a\nb\nc\nd\ne\nf\ng\nh");
      if (kind === "keyword length") await keywords.fill("first\n" + "😀".repeat(128));
      if (kind === "combined") await output.fill("字".repeat(999));
      await expect(alert).toHaveCount(0);
      await expect(region.locator('[aria-invalid="true"]')).toHaveCount(0);
      await expect(keywords).toHaveAccessibleName("檢索關鍵詞（一行一組）");
      await submit.click();
      await accepted(page, observed);
      if (fieldIssue) expect(observed.requests[0].intent.input).toBe("文".repeat(2000));
      if (kind === "keyword count")
        expect(observed.requests[0].keywords).toEqual(["a", "b", "c", "d", "e", "f", "g", "h"]);
      if (kind === "keyword length")
        expect(observed.requests[0].keywords).toEqual(["first", "😀".repeat(128)]);
      if (kind === "combined")
        expect(observed.requests[0].intent).toEqual({
          input: "文".repeat(1000),
          output: "字".repeat(999),
          tools: null,
          data: null,
          environment: null,
        });
    });
  }
}

import AxeBuilder from "./axe";
import { expect, test, type Page } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import {
  SKILL,
  VERSION,
  TEST_CASE,
  PREFLIGHT,
  RUN,
  platformResponse,
} from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

const UUID_SKILL = "aaaaaa11-1111-4111-8111-111111111111";
const UUID_VERSION = "bbbbbb22-2222-4222-8222-222222222222";
const UUID_TEST_CASE = "cccccc33-3333-4333-8333-333333333333";
const UUID_OLDER = "dddddd44-4444-4444-8444-444444444444";

async function stubUuidPreflight(page: Page, status: number) {
  const writes: { path: string; body: unknown }[] = [];
  const errors: string[] = [];
  let reads = 0;
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route(/\/(api\/skills|skills|test-cases)\//, (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path === `/api/skills/${UUID_SKILL}`)
      return route.fulfill({
        json: {
          ...(platformResponse(`/api/skills/${SKILL}`).body as object),
          skill_id: UUID_SKILL.toUpperCase(),
        },
      });
    if (path === `/test-cases/${UUID_TEST_CASE}`)
      return route.fulfill({
        json: {
          ...(platformResponse(`/test-cases/${TEST_CASE}`).body as object),
          test_case_id: UUID_TEST_CASE.toUpperCase(),
          skill_id: UUID_SKILL.toUpperCase(),
        },
      });
    if (path === `/skills/${UUID_SKILL}/versions`)
      return route.fulfill({
        json: {
          versions: [
            {
              version_id: UUID_VERSION,
              version_number: 2,
              content_hash: "hash-current",
              created_at: "2026-08-02T00:00:00Z",
            },
            {
              version_id: UUID_OLDER,
              version_number: 1,
              content_hash: "hash-older",
              created_at: "2026-08-01T00:00:00Z",
            },
          ],
        },
      });
    if (path === `/skills/${UUID_SKILL}/runs/preflight`) {
      reads++;
      const version = url.searchParams.get("version_id")!;
      expect(url.searchParams.get("test_case_id")).toBe(UUID_TEST_CASE);
      expect([UUID_VERSION, UUID_OLDER]).toContain(version);
      return route.fulfill({
        json: {
          ...PREFLIGHT,
          summary_hash: version === UUID_VERSION ? "hash-current" : "hash-older",
          summary: {
            ...PREFLIGHT.summary,
            skill_version_id: version.toUpperCase(),
            test_case_id: UUID_TEST_CASE.toUpperCase(),
          },
        },
      });
    }
    if (path === `/skills/${UUID_SKILL}/runs/preflight/confirm`) {
      const body = route.request().postDataJSON();
      writes.push({ path, body });
      return route.fulfill({
        status: 201,
        json: { confirmed: true, summary_hash: body.summary_hash },
      });
    }
    if (path === `/skills/${UUID_SKILL}/runs`) {
      writes.push({ path, body: route.request().postDataJSON() });
      return route.fulfill(
        status === 201
          ? { status, json: { run_id: RUN, status: "queued", provider: "unassigned" } }
          : { status, json: { error: "internal error" } },
      );
    }
    return route.fallback();
  });
  return {
    writes,
    errors,
    get reads() {
      return reads;
    },
  };
}

for (const width of [375, 1280]) {
  for (const [status, outcome, currentAction, nextAction] of [
    [201, "試跑紀錄已建立。", undefined, "我確認以上權限,開始試跑"],
    [500, "無法確認試跑是否已開始。", "核對後仍要再次開始試跑", "核對後用目前版本建立新的試跑"],
  ] as const) {
    test(`case-equivalent preflight preserves a ${status} creation outcome and separates another Version at ${width}px`, async ({
      page,
    }) => {
      await stubPlatform(page);
      await page.setViewportSize({ width, height: 900 });
      const observed = await stubUuidPreflight(page, status);
      const { writes, errors } = observed;
      await page.goto(
        `/skills/${UUID_SKILL.toUpperCase()}/test-cases/${UUID_TEST_CASE.toUpperCase()}/runs/new?version=${UUID_VERSION.toUpperCase()}`,
      );
      const start = page.getByRole("button", { name: "我確認以上權限,開始試跑", exact: true });
      await expect(start).toBeEnabled();
      const picker = page.getByLabel("小工具 Version", { exact: true });
      await expect(picker).toHaveValue(UUID_VERSION);
      expect(writes).toEqual([]);
      await start.click();
      const result = page.getByRole("region", { name: "試跑建立結果", exact: true });
      await expect(result).toContainText(outcome);
      expect(writes).toEqual([
        {
          path: `/skills/${UUID_SKILL}/runs/preflight/confirm`,
          body: {
            version_id: UUID_VERSION,
            test_case_id: UUID_TEST_CASE,
            summary_hash: "hash-current",
          },
        },
        {
          path: `/skills/${UUID_SKILL}/runs`,
          body: {
            version_id: UUID_VERSION,
            test_case_id: UUID_TEST_CASE,
            confirmed_summary_hash: "hash-current",
          },
        },
      ]);
      await picker.focus();
      await picker.selectOption(UUID_VERSION);
      await expect(page).toHaveURL(
        new URL(
          `/skills/${UUID_SKILL.toUpperCase()}/test-cases/${UUID_TEST_CASE.toUpperCase()}/runs/new?version=${UUID_VERSION}`,
          page.url(),
        ).href,
      );
      await expect(result).toContainText(outcome);
      await expect(result).not.toContainText("這是先前選擇版本的建立結果");
      await expect(picker).toBeFocused();
      await expect(picker).toBeInViewport({ ratio: 1 });
      expect(observed.reads).toBe(1);
      expect(writes).toHaveLength(2);
      if (currentAction)
        await expect(page.getByRole("button", { name: currentAction, exact: true })).toBeEnabled();
      else await expect(start).toHaveCount(0);
      await picker.selectOption(UUID_OLDER);
      await expect(page.getByRole("button", { name: nextAction, exact: true })).toBeEnabled();
      await expect(result).toContainText("這是先前選擇版本的建立結果");
      await expect(
        result.getByRole("link", { name: "檢視先前選擇的版本", exact: true }),
      ).toHaveAttribute("href", `/skills/${UUID_SKILL}/versions/${UUID_VERSION}`);
      await expect(picker).toBeFocused();
      await expect(picker).toBeInViewport({ ratio: 1 });
      expect(observed.reads).toBe(2);
      expect(writes).toHaveLength(2);
      expect(errors).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(
        false,
      );
      await result.screenshot({ path: test.info().outputPath("preflight-identity-outcome.png") });
    });
  }
}

for (const owner of ["version", "test case"] as const) {
  for (const width of [375, 1280]) {
    test(`a summary for another ${owner} requires a matching reread before confirmation at ${width}px`, async ({
      page,
    }, info) => {
      await stubPlatform(page);
      await page.setViewportSize({ width, height: 900 });
      let reads = 0;
      const writes: string[] = [];
      page.on("request", (request) => {
        if (request.method() === "POST") writes.push(request.url());
      });
      let release!: () => void;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route(`**/skills/${SKILL}/runs/preflight?*`, async (route) => {
        const url = new URL(route.request().url());
        expect(url.searchParams.get("version_id")).toBe(VERSION);
        expect(url.searchParams.get("test_case_id")).toBe(TEST_CASE);
        reads += 1;
        if (reads === 1)
          return route.fulfill({
            json: {
              ...PREFLIGHT,
              summary: {
                ...PREFLIGHT.summary,
                ...(owner === "version"
                  ? { skill_version_id: "55555555-5555-4555-8555-555555555555" }
                  : { test_case_id: "66666666-6666-4666-8666-666666666666" }),
              },
            },
          });
        await held;
        return route.fulfill({ json: PREFLIGHT });
      });
      try {
        await page.goto(`/skills/${SKILL}/test-cases/${TEST_CASE}/runs/new?version=${VERSION}`);
        const main = page.getByRole("main");
        const confirm = page.getByRole("button", {
          name: "我確認以上權限,開始試跑",
          exact: true,
        });
        await expect(main.getByRole("alert")).toContainText("暫時無法讀取權限摘要");
        await expect(confirm).toHaveCount(0);
        await expect(main.locator(".preflight-facts")).toHaveCount(0);
        expect(writes).toEqual([]);
        const failureAxe = await new AxeBuilder({ page }).include("main").analyze();
        await writeFile(
          info.outputPath("preflight-context-failure-a11y.json"),
          JSON.stringify(failureAxe),
        );
        expect(failureAxe.violations).toEqual([]);
        expect(failureAxe.incomplete).toEqual([]);
        await page.screenshot({ path: info.outputPath("foreign-summary.png") });
        await main.getByRole("button", { name: "再試一次", exact: true }).click();
        await expect.poll(() => reads).toBe(2);
        const heading = page.getByRole("heading", {
          name: "執行前權限確認",
          exact: true,
        });
        await expect(heading).toBeFocused();
        await expect(confirm).toHaveCount(0);
        release();
        await expect(confirm).toBeEnabled();
        await expect(main.getByRole("alert")).toHaveCount(0);
        await expect(main.locator(".preflight-facts")).toContainText("rows.csv");
        await expect(page.getByLabel("小工具 Version", { exact: true })).toHaveValue(VERSION);
        await expect(heading).toBeFocused();
        expect(new URL(page.url()).searchParams.get("version")).toBe(VERSION);
        expect(writes).toEqual([]);
        expect(reads).toBe(2);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        const axe = await new AxeBuilder({ page }).include("main").analyze();
        await writeFile(info.outputPath("preflight-context-a11y.json"), JSON.stringify(axe));
        expect(axe.violations).toEqual([]);
        expect(axe.incomplete).toEqual([]);
        await page.screenshot({ path: info.outputPath("matching-summary.png") });
      } finally {
        release();
      }
    });
  }
}

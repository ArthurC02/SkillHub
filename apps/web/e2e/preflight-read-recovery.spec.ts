import { expect, test } from "@playwright/test";
import AxeBuilder from "./axe";
import {
  SKILL,
  TEST_CASE,
  VERSION,
  RUN,
  PREFLIGHT,
  platformResponse,
} from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

for (const width of [375, 1280]) {
  for (const journey of ["detail", "datasets", "preflight"] as const) {
    test(`unreadable Test Case recovers its ${journey} journey without writes at ${width}px`, async ({
      page,
    }) => {
      await stubPlatform(page);
      await page.setViewportSize({ width, height: 900 });
      let healthy = false;
      let reads = 0;
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const writes: string[] = [];
      const errors: string[] = [];
      page.on("request", (request) => {
        if (["POST", "PATCH", "DELETE"].includes(request.method())) writes.push(request.url());
      });
      page.on("pageerror", (error) => errors.push(error.message));
      await page.route(`**/test-cases/${TEST_CASE}`, async (route) => {
        if (route.request().isNavigationRequest()) return route.fallback();
        reads++;
        const body = platformResponse(route.request().url()).body as object;
        if (healthy) {
          await gate;
          return route.fulfill({ json: body });
        }
        const broken =
          journey === "preflight"
            ? { acceptance_criteria: undefined }
            : journey === "datasets"
              ? { test_case_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }
              : {
                  acceptance_criteria: [
                    {
                      id: "c1",
                      text: "完成任務",
                      source: "user",
                      confirmed_at: null,
                      check: { kind: "all", children: [null] },
                    },
                  ],
                };
        return route.fulfill({ json: { ...body, ...broken } });
      });
      try {
        const path =
          journey === "preflight"
            ? `/skills/${SKILL}/test-cases/${TEST_CASE}/runs/new`
            : `/lab/test-cases/${TEST_CASE}${journey === "datasets" ? "/datasets" : ""}`;
        await page.goto(`${path}?version=${VERSION}`);
        const main = page.getByRole("main");
        await expect(main.getByRole("alert")).toContainText("無法讀取測試題");
        await expect(main.locator("textarea,input[type=file],.preflight-facts")).toHaveCount(0);
        expect(errors).toEqual([]);
        expect(reads).toBe(1);
        expect(writes).toEqual([]);
        healthy = true;
        const retry = main.getByRole("button", { name: "再試一次", exact: true });
        await retry.focus();
        await page.keyboard.press("Enter");
        await expect.poll(() => reads).toBe(2);
        release();
        await expect(main.getByRole("alert")).toHaveCount(0);
        if (journey === "detail") await expect(main.locator("#edit-name")).toHaveValue("去重複列");
        if (journey === "datasets") await expect(main.locator("input[type=file]")).toBeEnabled();
        if (journey === "preflight")
          await expect(
            main.getByRole("button", { name: "我確認以上權限,開始試跑", exact: true }),
          ).toBeEnabled();
        expect(reads).toBe(2);
        expect(writes).toEqual([]);
        expect(errors).toEqual([]);
        expect(new URL(page.url()).searchParams.get("version")).toBe(VERSION);
        expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(
          false,
        );
        if (width === 375)
          await main.screenshot({
            path: test.info().outputPath(`test-case-${journey}-recovered.png`),
          });
      } finally {
        release();
      }
    });
  }
}

for (const width of [375, 1280]) {
  for (const failedRead of [false, true]) {
    test(`changed permissions require a readable new summary before another confirmation; read fails ${failedRead} at ${width}px`, async ({
      page,
    }) => {
      await stubPlatform(page);
      await page.setViewportSize({ width, height: 900 });
      let reads = 0;
      let healthy = !failedRead;
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const writes: { path: string; body: unknown }[] = [];
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.route(`**/skills/${SKILL}/runs/preflight?*`, async (route) => {
        reads++;
        if (reads === 1) return route.fulfill({ json: PREFLIGHT });
        await gate;
        return route.fulfill(
          healthy
            ? {
                json: {
                  ...PREFLIGHT,
                  summary_hash: "hash-two",
                  summary: { ...PREFLIGHT.summary, tools: ["refreshed-tool"] },
                },
              }
            : { status: 503, json: { error: "service unavailable" } },
        );
      });
      await page.route(`**/skills/${SKILL}/runs/preflight/confirm`, (route) => {
        const body = route.request().postDataJSON();
        writes.push({ path: new URL(route.request().url()).pathname, body });
        return route.fulfill(
          writes.length === 1
            ? {
                status: 422,
                json: { error: "權限摘要在你確認之前已經變了；請看過重新讀取的摘要後再確認一次。" },
              }
            : { status: 201, json: { confirmed: true, summary_hash: "hash-two" } },
        );
      });
      await page.route(`**/skills/${SKILL}/runs`, (route) => {
        writes.push({
          path: new URL(route.request().url()).pathname,
          body: route.request().postDataJSON(),
        });
        return route.fulfill({
          status: 201,
          json: { run_id: RUN, status: "queued", provider: "unassigned" },
        });
      });
      try {
        await page.goto(
          `/skills/${SKILL}/test-cases/${TEST_CASE}/runs/new?version=${VERSION}&against=${RUN}`,
        );
        const start = page.getByRole("button", { name: "我確認以上權限,開始試跑", exact: true });
        await start.click();
        await expect.poll(() => reads).toBe(2);
        const summary = page.locator(".preflight-body");
        await expect(summary.getByRole("status")).toContainText("載入權限摘要中");
        await expect(summary.locator(".preflight-facts")).toHaveCount(0);
        await expect(start).toHaveCount(0);
        expect(writes).toHaveLength(1);
        if (width === 375)
          await summary.screenshot({ path: test.info().outputPath("waiting-for-new-summary.png") });
        release();
        const result = page.getByRole("region", { name: "試跑建立結果", exact: true });
        await expect(result.getByRole("alert")).toBeFocused();
        await expect(result).toContainText("這次試跑沒有開始：權限摘要");
        if (failedRead) {
          await expect(summary.getByRole("alert")).toContainText("暫時無法讀取權限摘要");
          await expect(start).toHaveCount(0);
          healthy = true;
          const retry = summary.getByRole("button", { name: "再試一次", exact: true });
          await retry.focus();
          await page.keyboard.press("Enter");
          await expect(
            page.getByRole("heading", { name: "執行前權限確認", exact: true }),
          ).toBeFocused();
        }
        await expect(start).toBeEnabled();
        await expect(summary).toContainText("refreshed-tool");
        expect(writes).toHaveLength(1);
        await start.click();
        await expect(result).toContainText("試跑紀錄已建立。");
        expect(writes).toEqual([
          {
            path: `/skills/${SKILL}/runs/preflight/confirm`,
            body: {
              version_id: VERSION,
              test_case_id: TEST_CASE,
              summary_hash: PREFLIGHT.summary_hash,
            },
          },
          {
            path: `/skills/${SKILL}/runs/preflight/confirm`,
            body: { version_id: VERSION, test_case_id: TEST_CASE, summary_hash: "hash-two" },
          },
          {
            path: `/skills/${SKILL}/runs`,
            body: {
              version_id: VERSION,
              test_case_id: TEST_CASE,
              confirmed_summary_hash: "hash-two",
            },
          },
        ]);
        expect(reads).toBe(failedRead ? 3 : 2);
        expect(errors).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(
          false,
        );
      } finally {
        release();
      }
    });
  }

  for (const [owner, endpoint, waiting] of [
    ["test case", `/test-cases/${TEST_CASE}`, "載入測試題脈絡中"],
    ["versions", `/skills/${SKILL}/versions`, "正在確認這個 Version"],
  ] as const) {
    test(`returning to preflight waits for its cached ${owner} before reading a summary at ${width}px`, async ({
      page,
    }) => {
      await stubPlatform(page);
      await page.setViewportSize({ width, height: 900 });
      let hold = false;
      let failRead = false;
      let reads = 0;
      let release!: () => void;
      let recheckStarted!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const rechecking = new Promise<void>((resolve) => (recheckStarted = resolve));
      const writes: string[] = [];
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("request", (request) => {
        if (request.method() === "POST") writes.push(request.url());
        if (new URL(request.url()).pathname === `/skills/${SKILL}/runs/preflight`) reads++;
      });
      await page.route(`**${endpoint}`, async (route) => {
        if (failRead) {
          failRead = false;
          return route.fulfill({ status: 503, json: { error: "service unavailable" } });
        }
        if (hold) {
          recheckStarted();
          await gate;
        }
        return route.fulfill({ json: platformResponse(route.request().url()).body });
      });
      try {
        await page.goto(
          `/skills/${SKILL}/test-cases/${TEST_CASE}/runs/new?version=${VERSION}&against=${RUN}`,
        );
        const start = page.getByRole("button", { name: "我確認以上權限,開始試跑", exact: true });
        await expect(start).toBeEnabled();
        failRead = true;
        await page.getByRole("link", { name: "驗證", exact: true }).click();
        const readScope =
          owner === "versions" ? page.locator(".test-case-context") : page.getByRole("main");
        await expect(readScope.getByRole("alert")).toContainText(
          owner === "versions" ? "Version 清單" : "無法讀取測試題",
        );
        hold = true;
        await readScope.getByRole("button", { name: "再試一次", exact: true }).click();
        await rechecking;
        const before = reads;
        await page.goBack();
        await rechecking;
        await expect(page.locator(".preflight-body")).toContainText(waiting);
        await expect(start).toHaveCount(0);
        expect(reads).toBe(before);
        expect(writes).toEqual([]);
        release();
        await expect(start).toBeEnabled();
        expect(reads).toBe(before + 1);
        expect(writes).toEqual([]);
        expect(errors).toEqual([]);
        expect(new URL(page.url()).searchParams.get("version")).toBe(VERSION);
        expect(new URL(page.url()).searchParams.get("against")).toBe(RUN);
      } finally {
        release();
      }
    });
  }
}

for (const [owner, endpoint, sentence] of [
  ["skill", `/api/skills/${SKILL}`, "暫時無法讀取這個小工具"],
  ["test case", `/test-cases/${TEST_CASE}`, "暫時無法讀取測試題"],
  ["summary", `/skills/${SKILL}/runs/preflight`, "暫時無法讀取權限摘要"],
] as const) {
  test(`preflight recovers its unreadable ${owner} without starting a Run or losing context`, async ({
    page,
  }) => {
    await stubPlatform(page);
    await page.setViewportSize({ width: 375, height: 900 });
    let reads = 0;
    let documents = 0;
    const writes: string[] = [];
    page.on("request", (request) => {
      if (request.resourceType() === "document") documents += 1;
      if (request.method() === "POST") writes.push(request.url());
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(`**${endpoint}*`, async (route) => {
      const request = route.request();
      if (new URL(request.url()).pathname !== endpoint || request.method() !== "GET")
        return route.fallback();
      reads += 1;
      if (reads === 1)
        return route.fulfill({ status: 503, json: { error: "service unavailable" } });
      await gate;
      return route.fulfill({ json: platformResponse(request.url()).body });
    });
    try {
      await page.goto(
        `/skills/${SKILL}/test-cases/${TEST_CASE}/runs/new?version=${VERSION}&against=${RUN}`,
      );
      const main = page.getByRole("main");
      await expect(main.getByRole("alert")).toContainText(sentence);
      expect(reads).toBe(1);
      const retry = main.getByRole("button", { name: "再試一次", exact: true });
      await expect(retry).toBeVisible();
      await retry.focus();
      await page.keyboard.press("Enter");
      await expect.poll(() => reads).toBe(2);
      const heading = page.getByRole("heading", { name: "執行前權限確認", exact: true });
      await expect(heading).toBeFocused();
      await expect(main.getByRole("button", { name: "再試一次", exact: true })).toHaveCount(0);
      expect(writes).toEqual([]);
      release();
      await expect(main.getByRole("alert")).toHaveCount(0);
      await expect(main.locator(".preflight-context")).toContainText("PDF Summariser");
      await expect(main.locator(".preflight-context")).toContainText("去重複列");
      await expect(page.getByLabel("小工具 Version", { exact: true })).toHaveValue(VERSION);
      await expect(
        page.getByRole("button", { name: "我確認以上權限,開始試跑", exact: true }),
      ).toBeEnabled();
      await expect(heading).toBeFocused();
      expect(reads).toBe(2);
      expect(documents).toBe(1);
      expect(writes).toEqual([]);
      const url = new URL(page.url());
      expect(url.searchParams.get("version")).toBe(VERSION);
      expect(url.searchParams.get("against")).toBe(RUN);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      await page.screenshot({
        path: test.info().outputPath("preflight-recovered.png"),
        fullPage: true,
      });
    } finally {
      release();
    }
  });
}

import { expect, test, type Page } from "@playwright/test";
import {
  OTHER_RUN,
  PREFLIGHT,
  RUN,
  SKILL,
  TEST_CASE,
  VERSION,
} from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";
import AxeBuilder, { auditsAccessibility } from "./axe";

async function verifyStartLayout(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (auditsAccessibility(test.info())) {
    const report = await new AxeBuilder({ page }).include("main").analyze();
    expect(report.passes.length).toBeGreaterThan(0);
    expect(report.testEngine.version).not.toBe("not run");
    expect(report.violations).toEqual([]);
    expect(report.incomplete).toEqual([]);
  }
}

async function verifyRunHandoff(page: Page) {
  const result = page.getByRole("link", { name: "查看這次試跑的進度與結果", exact: true });
  await expect(result).toBeFocused();
  await expect(result).toBeInViewport();
  await expect(result).toHaveAttribute("href", `/runs/${RUN}`);
  const comparison = page.getByRole("link", { name: "和改版前的那次試跑逐條比較", exact: true });
  await page.keyboard.press("Tab");
  await expect(comparison).toBeFocused();
  await expect(comparison).toHaveAttribute("href", `/runs/${RUN}/compare?against=${OTHER_RUN}`);
  await page.keyboard.press("Shift+Tab");
  await expect(result).toBeFocused();
}

for (const width of [375, 1280]) {
  for (const phase of ["confirm", "start"]) {
    for (const refused of [false, true]) {
      test(`${phase} ${refused ? "refusal" : "success"} keeps the submitted Run version until its response at ${width}px`, async ({
        page,
      }) => {
        await stubPlatform(page);
        await page.setViewportSize({ width, height: 900 });
        let release!: () => void;
        const held = new Promise<void>((resolve) => {
          release = resolve;
        });
        let entered!: () => void;
        const started = new Promise<void>((resolve) => {
          entered = resolve;
        });
        const confirmations: unknown[] = [];
        const runs: unknown[] = [];
        await page.route("**/runs/preflight?*", (route) =>
          route.fulfill({
            json: {
              ...PREFLIGHT,
              summary: {
                ...PREFLIGHT.summary,
                skill_version_id: new URL(route.request().url()).searchParams.get("version_id"),
              },
            },
          }),
        );
        await page.route("**/runs/preflight/confirm", async (route) => {
          confirmations.push(route.request().postDataJSON());
          if (phase === "confirm") {
            entered();
            await held;
          }
          return route.fulfill({
            status: phase === "confirm" && refused ? 403 : 201,
            json:
              phase === "confirm" && refused
                ? { error: "closed beta" }
                : {
                    confirmed: true,
                    summary_hash: PREFLIGHT.summary_hash,
                    confirmed_at: "2026-11-03T10:00:00Z",
                  },
          });
        });
        await page.route(`**/skills/${SKILL}/runs`, async (route) => {
          runs.push(route.request().postDataJSON());
          if (phase === "start") {
            entered();
            await held;
          }
          return route.fulfill({
            status: refused ? 403 : 201,
            json: refused
              ? { error: "closed beta" }
              : { run_id: RUN, status: "queued", provider: "unassigned" },
          });
        });
        try {
          await page.goto(
            `/skills/${SKILL}/test-cases/${TEST_CASE}/runs/new?version=${VERSION}&against=${OTHER_RUN}`,
          );
          const begin = page.getByRole("button", { name: "我確認以上權限,開始試跑", exact: true });
          await expect(begin).toBeEnabled();
          await begin.click();
          await started;
          const picker = page.getByLabel("小工具 Version", { exact: true });
          await expect(picker).toBeDisabled();
          await expect(picker).toHaveAccessibleDescription(
            "正在確認權限並建立這次試跑；收到結果後才能切換版本。",
          );
          await expect(
            page.getByRole("status").filter({ hasText: "正在確認權限並建立這次試跑" }),
          ).toContainText("離開此頁不代表取消");
          await expect(
            page.getByRole("status").filter({ hasText: "正在確認權限並建立這次試跑" }),
          ).toBeInViewport();
          await verifyStartLayout(page);
          await page.screenshot({ path: test.info().outputPath("run-start-pending.png") });
          release();
          if (refused)
            await expect(
              page.getByRole("alert").filter({ hasText: "這個帳號還沒有封測邀請" }),
            ).toBeVisible();
          else await verifyRunHandoff(page);
          await expect(picker).toBeEnabled();
          await verifyStartLayout(page);
          await page.screenshot({ path: test.info().outputPath("run-start-result.png") });
          await expect(picker).toHaveValue(VERSION);
          expect(confirmations).toEqual([
            { version_id: VERSION, test_case_id: TEST_CASE, summary_hash: PREFLIGHT.summary_hash },
          ]);
          expect(runs).toEqual(
            phase === "confirm" && refused
              ? []
              : [
                  {
                    version_id: VERSION,
                    test_case_id: TEST_CASE,
                    confirmed_summary_hash: PREFLIGHT.summary_hash,
                  },
                ],
          );
          const older = await picker.locator("option").nth(1).getAttribute("value");
          await picker.selectOption(older!);
          await expect(begin).toBeEnabled();
          expect(new URL(page.url()).searchParams.get("version")).toBe(older);
          expect(new URL(page.url()).searchParams.get("against")).toBe(OTHER_RUN);
          await expect(
            page.getByRole("link", { name: "查看這次試跑的進度與結果", exact: true }),
          ).toHaveCount(refused ? 0 : 1);
          await expect(
            page.getByText("這是先前選擇版本的建立結果；尚未用目前版本送出新的建立要求。", {
              exact: false,
            }),
          ).toBeVisible();
          expect(confirmations).toHaveLength(1);
        } finally {
          release();
        }
      });
    }
  }

  test(`an uncertain Run remains tied to its submitted version after choosing another at ${width}px`, async ({
    page,
  }) => {
    await stubPlatform(page);
    await page.setViewportSize({ width, height: 900 });
    const confirmations: unknown[] = [];
    const runs: unknown[] = [];
    await page.route("**/runs/preflight?*", (route) => {
      const version = new URL(route.request().url()).searchParams.get("version_id");
      return route.fulfill({
        json: {
          ...PREFLIGHT,
          summary_hash: version === VERSION ? "hash-original" : "hash-alternate",
          summary: { ...PREFLIGHT.summary, skill_version_id: version },
        },
      });
    });
    await page.route("**/runs/preflight/confirm", (route) => {
      const request = route.request().postDataJSON();
      confirmations.push(request);
      return route.fulfill({
        status: 201,
        json: {
          confirmed: true,
          summary_hash: request.summary_hash,
          confirmed_at: "2026-11-03T10:00:00Z",
        },
      });
    });
    await page.route(`**/skills/${SKILL}/runs`, (route) => {
      runs.push(route.request().postDataJSON());
      return route.fulfill({
        status: runs.length === 1 ? 503 : 201,
        json:
          runs.length === 1
            ? { error: "service unavailable" }
            : { run_id: RUN, status: "queued", provider: "unassigned" },
      });
    });
    await page.goto(`/skills/${SKILL}/test-cases/${TEST_CASE}/runs/new?version=${VERSION}`);
    const begin = page.getByRole("button", { name: "我確認以上權限,開始試跑", exact: true });
    await expect(begin).toBeEnabled();
    await begin.click();
    await expect(
      page.getByRole("alert").filter({ hasText: "無法確認試跑是否已開始" }),
    ).toBeVisible();
    const picker = page.getByLabel("小工具 Version", { exact: true });
    const older = await picker.locator("option").nth(1).getAttribute("value");
    await picker.selectOption(older!);
    await expect(picker).toHaveValue(older!);
    const outcome = page.getByRole("region", { name: "試跑建立結果", exact: true });
    await expect(outcome).toContainText("這是先前選擇版本的建立結果");
    await expect(outcome).toContainText("無法確認試跑是否已開始");
    await expect(
      outcome.getByRole("link", { name: "檢視先前選擇的版本", exact: true }),
    ).toHaveAttribute("href", `/skills/${SKILL}/versions/${VERSION}`);
    await expect(outcome.getByRole("link", { name: "查看試跑紀錄", exact: true })).toHaveAttribute(
      "href",
      "/workspace/runs",
    );
    expect(runs).toHaveLength(1);
    await verifyStartLayout(page);
    await outcome.scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath("run-previous-version-unknown.png") });
    await picker.selectOption(VERSION);
    await expect(outcome).toContainText("無法確認試跑是否已開始");
    await picker.selectOption(older!);
    const retry = page.getByRole("button", { name: "核對後用目前版本建立新的試跑", exact: true });
    await expect(retry).toBeEnabled();
    await retry.click();
    await expect(
      page.getByRole("link", { name: "查看這次試跑的進度與結果", exact: true }),
    ).toBeFocused();
    expect(confirmations).toEqual([
      { version_id: VERSION, test_case_id: TEST_CASE, summary_hash: "hash-original" },
      { version_id: older, test_case_id: TEST_CASE, summary_hash: "hash-alternate" },
    ]);
    expect(runs).toEqual([
      { version_id: VERSION, test_case_id: TEST_CASE, confirmed_summary_hash: "hash-original" },
      { version_id: older, test_case_id: TEST_CASE, confirmed_summary_hash: "hash-alternate" },
    ]);
  });

  test(`browser Back retains the pending Run and its original receipt at ${width}px`, async ({
    page,
  }) => {
    await stubPlatform(page);
    await page.setViewportSize({ width, height: 900 });
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const runs: unknown[] = [];
    await page.route("**/runs/preflight?*", (route) =>
      route.fulfill({
        json: {
          ...PREFLIGHT,
          summary: {
            ...PREFLIGHT.summary,
            skill_version_id: new URL(route.request().url()).searchParams.get("version_id"),
          },
        },
      }),
    );
    await page.route("**/runs/preflight/confirm", (route) =>
      route.fulfill({
        status: 201,
        json: {
          confirmed: true,
          summary_hash: PREFLIGHT.summary_hash,
          confirmed_at: "2026-11-03T10:00:00Z",
        },
      }),
    );
    await page.route(`**/skills/${SKILL}/runs`, async (route) => {
      runs.push(route.request().postDataJSON());
      await held;
      return route.fulfill({
        status: 201,
        json: { run_id: RUN, status: "queued", provider: "unassigned" },
      });
    });
    try {
      await page.goto(`/skills/${SKILL}/test-cases/${TEST_CASE}/runs/new?version=${VERSION}`);
      const picker = page.getByLabel("小工具 Version", { exact: true });
      const begin = page.getByRole("button", { name: "我確認以上權限,開始試跑", exact: true });
      await expect(begin).toBeEnabled();
      const older = await picker.locator("option").nth(1).getAttribute("value");
      await picker.selectOption(older!);
      await expect(begin).toBeEnabled();
      await picker.selectOption(VERSION);
      await expect(begin).toBeEnabled();
      await begin.click();
      await expect.poll(() => runs.length).toBe(1);
      await page.goBack();
      await expect(picker).toHaveValue(older!);
      await expect(picker).toBeDisabled();
      const outcome = page.getByRole("region", { name: "試跑建立結果", exact: true });
      await expect(outcome).toContainText("這是先前選擇版本的建立結果");
      await expect(outcome).toContainText("正在確認權限並建立這次試跑");
      release();
      const result = outcome.getByRole("link", { name: "查看這次試跑的進度與結果", exact: true });
      await expect(result).toHaveAttribute("href", `/runs/${RUN}`);
      await expect(result).not.toBeFocused();
      await expect(picker).toBeEnabled();
      await expect(begin).toBeEnabled();
      expect(runs).toEqual([
        {
          version_id: VERSION,
          test_case_id: TEST_CASE,
          confirmed_summary_hash: PREFLIGHT.summary_hash,
        },
      ]);
      await verifyStartLayout(page);
      await outcome.scrollIntoViewIfNeeded();
      await page.screenshot({ path: test.info().outputPath("run-history-result.png") });
      await picker.selectOption(VERSION);
      await expect(result).toBeVisible();
      await expect(begin).toHaveCount(0);
      expect(runs).toHaveLength(1);
    } finally {
      release();
    }
  });

  test(`a completed Run start preserves a deliberate focus move at ${width}px`, async ({
    page,
  }) => {
    await stubPlatform(page);
    await page.setViewportSize({ width, height: 900 });
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/runs/preflight/confirm", (route) =>
      route.fulfill({
        status: 201,
        json: {
          confirmed: true,
          summary_hash: PREFLIGHT.summary_hash,
          confirmed_at: "2026-11-03T10:00:00Z",
        },
      }),
    );
    await page.route(`**/skills/${SKILL}/runs`, async (route) => {
      await held;
      return route.fulfill({
        status: 201,
        json: { run_id: RUN, status: "queued", provider: "unassigned" },
      });
    });
    try {
      await page.goto(`/skills/${SKILL}/test-cases/${TEST_CASE}/runs/new?version=${VERSION}`);
      const begin = page.getByRole("button", { name: "我確認以上權限,開始試跑", exact: true });
      await expect(begin).toBeEnabled();
      await begin.click();
      await expect(page.getByRole("button", { name: "開始中…", exact: true })).toBeDisabled();
      const overview = page
        .getByRole("navigation", { name: "這個小工具的工作台", exact: true })
        .getByRole("link", { name: "總覽", exact: true });
      await overview.focus();
      await expect(overview).toBeFocused();
      await expect(overview).toBeInViewport();
      const scroll = await page.evaluate(() => scrollY);
      release();
      await expect(
        page.getByRole("link", { name: "查看這次試跑的進度與結果", exact: true }),
      ).toBeVisible();
      await expect(overview).toBeFocused();
      expect(await page.evaluate(() => scrollY)).toBe(scroll);
    } finally {
      release();
    }
  });
}

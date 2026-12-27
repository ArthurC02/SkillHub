import AxeBuilder from "./axe";
import { expect, test, type Page } from "@playwright/test";
import { RUN, RUN_ARTIFACTS, platformResponse } from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

async function prepareCancellation(page: Page, status: number, recordedBeforeTrace = false) {
  await stubPlatform(page);
  const writes: string[] = [];
  const errors: string[] = [];
  let releasePost!: () => void;
  let releaseTrace!: () => void;
  let traceStarted!: () => void;
  let responded = false;
  let traceFails = recordedBeforeTrace;
  const post = new Promise<void>((resolve) => (releasePost = resolve));
  const trace = new Promise<void>((resolve) => (releaseTrace = resolve));
  const waitingTrace = new Promise<void>((resolve) => (traceStarted = resolve));
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route(`**/runs/${RUN}`, (route) => {
    if (route.request().isNavigationRequest()) return route.fallback();
    return route.fulfill({
      json: {
        ...(platformResponse(route.request().url()).body as object),
        status: "running",
        cancel_requested_at: responded && recordedBeforeTrace ? "2026-08-17T09:00:00Z" : undefined,
      },
    });
  });
  await page.route(`**/runs/${RUN}/trace`, async (route) => {
    if (responded && recordedBeforeTrace) {
      traceStarted();
      await trace;
      if (traceFails) return route.fulfill({ status: 503, json: { error: "trace unavailable" } });
    }
    return route.fulfill({
      json: {
        ...(platformResponse(route.request().url()).body as object),
        status: "running",
        complete: false,
      },
    });
  });
  await page.route(`**/runs/${RUN}/cancel`, async (route) => {
    expect(route.request().method()).toBe("POST");
    writes.push(new URL(route.request().url()).pathname);
    await post;
    responded = true;
    return route.fulfill(
      status === 202
        ? { status, json: { run_id: RUN, note: "request accepted" } }
        : { status, json: { error: "internal error" } },
    );
  });
  return {
    writes,
    errors,
    releasePost,
    releaseTrace,
    waitingTrace,
    recoverTrace() {
      traceFails = false;
    },
  };
}

for (const width of [375, 1280]) {
  for (const [status, message] of [
    [202, "已送出取消要求。"],
    [500, "取消結果尚未確認。"],
  ] as const) {
    for (const moved of [false, true]) {
      test(`cancellation ${status} keeps its result and respects moved focus ${moved} at ${width}px`, async ({
        page,
      }) => {
        const fixture = await prepareCancellation(page, status);
        await page.setViewportSize({ width, height: 900 });
        try {
          await page.goto(`/runs/${RUN}`);
          const group = page.getByRole("group", { name: "取消試跑操作", exact: true });
          const start = group.getByRole("button", { name: "取消這次試跑", exact: true });
          await expect(start).toBeVisible();
          await start.focus();
          await page.keyboard.press("Enter");
          const confirm = group.getByRole("button", { name: "確認取消", exact: true });
          await expect(confirm).toBeFocused();
          await expect(group).toContainText("仍要等平台完成停止與清理");
          await group.getByRole("button", { name: "返回", exact: true }).click();
          await expect(start).toBeFocused();
          expect(fixture.writes).toEqual([]);
          await page.keyboard.press("Enter");
          await expect(confirm).toBeFocused();
          await page.keyboard.press("Enter");
          await expect(
            group.getByRole("button", { name: "處理取消要求中…", exact: true }),
          ).toBeDisabled();
          await expect(group.getByRole("status")).toContainText("正在送出取消要求並核對試跑狀態");
          await expect(group.getByRole("button", { name: "返回", exact: true })).toBeDisabled();
          expect(fixture.writes).toEqual([`/runs/${RUN}/cancel`]);
          const other = page.getByRole("link", { name: "產出", exact: true });
          if (moved) await other.focus();
          fixture.releasePost();
          await expect(group).toContainText(message);
          await expect(moved ? other : group).toBeFocused();
          await expect(group).not.toContainText("正在送出取消要求並核對試跑狀態");
          await expect(group).not.toContainText("internal error");
          await expect(group).not.toContainText("request accepted");
          expect(fixture.writes).toEqual([`/runs/${RUN}/cancel`]);
          if (!moved) {
            await expect(group).toBeInViewport({ ratio: 1 });
            await group.screenshot({ path: test.info().outputPath("cancellation-outcome.png") });
            if (status === 500) {
              await page.keyboard.press("Tab");
              await expect(
                group.getByRole("button", { name: "核對後仍要再次取消", exact: true }),
              ).toBeFocused();
            }
          }
          expect(fixture.errors).toEqual([]);
          expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(
            false,
          );
        } finally {
          fixture.releasePost();
          fixture.releaseTrace();
        }
      });
    }
  }

  test(`a recorded cancellation survives a failed trace and read-only recovery at ${width}px`, async ({
    page,
  }) => {
    const fixture = await prepareCancellation(page, 500, true);
    await page.setViewportSize({ width, height: 900 });
    try {
      await page.goto(`/runs/${RUN}`);
      const group = page.getByRole("group", { name: "取消試跑操作", exact: true });
      await expect(group.getByRole("button", { name: "取消這次試跑", exact: true })).toBeVisible();
      await group.getByRole("button", { name: "取消這次試跑", exact: true }).click();
      await group.getByRole("button", { name: "確認取消", exact: true }).click();
      await expect(
        group.getByRole("button", { name: "處理取消要求中…", exact: true }),
      ).toBeDisabled();
      fixture.releasePost();
      await fixture.waitingTrace;
      await expect(group).toContainText("平台已收到取消要求");
      await expect(group).toContainText("正在送出取消要求並核對試跑狀態");
      await expect(group).toBeFocused();
      const other = page.getByRole("link", { name: "產出", exact: true });
      await other.focus();
      fixture.releaseTrace();
      const trace = page.locator("#run-trace");
      await expect(trace.getByRole("alert")).toContainText("無法讀取執行紀錄");
      await expect(group).toContainText("平台已記錄取消要求。");
      await expect(group.getByRole("button")).toHaveCount(0);
      await expect(other).toBeFocused();
      fixture.recoverTrace();
      await trace.getByRole("button", { name: "再試一次", exact: true }).click();
      await expect(trace.getByRole("alert")).toHaveCount(0);
      await expect(group).toContainText("平台已收到取消要求");
      expect(fixture.writes).toEqual([`/runs/${RUN}/cancel`]);
      expect(fixture.errors).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(
        false,
      );
    } finally {
      fixture.releasePost();
      fixture.releaseTrace();
    }
  });
}

for (const status of [204, 503, 403]) {
  test(`artifact deletion reply ${status} keeps its target, receipt and keyboard continuation clear`, async ({
    page,
  }, testInfo) => {
    await stubPlatform(page);
    await page.setViewportSize({ width: 375, height: 900 });
    let reads = 0;
    let deleted = false;
    let finish!: () => void;
    const held = new Promise<void>((resolve) => (finish = resolve));
    const writes: string[] = [];
    page.on("request", (request) => {
      if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) writes.push(request.url());
    });
    await page.route(`**/runs/${RUN}/artifacts`, (route) => {
      reads += 1;
      return route.fulfill({
        json: { ...RUN_ARTIFACTS, artifacts: deleted ? [] : RUN_ARTIFACTS.artifacts },
      });
    });
    const artifactId = RUN_ARTIFACTS.artifacts[0].artifact_id;
    await page.route(`**/runs/${RUN}/artifacts/${artifactId}`, async (route) => {
      expect(route.request().method()).toBe("DELETE");
      await held;
      deleted = status !== 403;
      return status === 204
        ? route.fulfill({ status })
        : route.fulfill({ status, json: { error: "request failed" } });
    });
    await page.goto(`/runs/${RUN}`);
    const section = page.locator("#run-artifacts");
    await section.getByRole("button", { name: "刪除", exact: true }).click();
    const scope = section.locator(".confirm-scope");
    await expect(scope).toContainText("summary.md");
    await expect(scope).toContainText("其他產出保留");
    expect(writes).toEqual([]);
    const confirm = section.getByRole("button", { name: "確認刪除", exact: true });
    await expect(confirm).toBeFocused();
    await page.screenshot({
      path: testInfo.outputPath(`artifact-delete-${status}-confirm-phone.png`),
    });
    await confirm.click();
    try {
      await expect(section.getByRole("button", { name: "送出中…", exact: true })).toBeDisabled();
      expect(writes).toHaveLength(1);
    } finally {
      finish();
    }
    const result = page.locator("#run-artifacts-result");
    const expected =
      status === 204
        ? "已刪除「summary.md」在這次試跑中的產出。試跑紀錄與評估判定保留。"
        : status === 503
          ? "沒有收到可確認的刪除回應"
          : "沒有刪成，可以再按一次。";
    await expect(result).toContainText(expected);
    await expect(result).toBeFocused();
    await expect(result).toBeInViewport({ ratio: 1 });
    expect(
      await result.evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        const header = document.querySelector(".app-header")!.getBoundingClientRect().bottom;
        return bounds.top >= header && bounds.bottom <= innerHeight;
      }),
    ).toBe(true);
    await expect(result).not.toContainText("檔案不再存在");
    await expect(section.locator(".download-item")).toHaveCount(status === 403 ? 1 : 0);
    expect(reads).toBe(status === 403 ? 1 : 2);
    expect(writes).toHaveLength(1);
    expect(new URL(writes[0]).pathname).toBe(`/runs/${RUN}/artifacts/${artifactId}`);
    expect((await new AxeBuilder({ page }).include("#run-artifacts").analyze()).violations).toEqual(
      [],
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({
      path: testInfo.outputPath(`artifact-delete-${status}-result-phone.png`),
    });
  });
}

for (const empty of [false, true]) {
  test(`artifact read failure withdraws cached ${empty ? "empty" : "populated"} claims and recovers locally`, async ({
    page,
  }, testInfo) => {
    await stubPlatform(page);
    await page.setViewportSize({ width: 375, height: 900 });
    let reads = 0;
    await page.route(`**/runs/${RUN}/artifacts`, (route) => {
      reads += 1;
      return reads === 2
        ? route.fulfill({ status: 503, json: { error: "service unavailable" } })
        : route.fulfill({
            json: {
              ...RUN_ARTIFACTS,
              artifacts: empty && reads === 1 ? [] : RUN_ARTIFACTS.artifacts,
            },
          });
    });
    await page.goto(`/runs/${RUN}`);
    const section = page.locator("#run-artifacts");
    if (empty)
      await expect(
        section.getByText("這次試跑沒有留下任何檔案產出。", { exact: true }),
      ).toBeVisible();
    else await expect(section.locator(".download-item")).toHaveCount(1);
    await page.locator('a[href="/policy"]').first().click();
    await expect(page.getByRole("heading", { name: "資料保存政策", exact: true })).toBeVisible();
    await page.goBack();
    await expect(section.getByRole("alert")).toContainText("產出清單");
    await expect(section.locator(".download-item")).toHaveCount(0);
    await expect(section.getByText("這次試跑沒有留下任何檔案產出。", { exact: true })).toHaveCount(
      0,
    );
    await section.getByRole("button", { name: "再試一次", exact: true }).click();
    await expect(section.locator(".download-item")).toHaveCount(1);
    await expect(page.locator("#run-artifacts-heading")).toBeFocused();
    expect(reads).toBe(3);
    expect((await new AxeBuilder({ page }).include("main").analyze()).violations).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.evaluate(() => scrollTo(0, 0));
    await page.screenshot({
      path: testInfo.outputPath("run-read-recovered-phone.png"),
      fullPage: true,
    });
  });
}

test("run context failure hides cached source navigation and retries that owner alone", async ({
  page,
}) => {
  await stubPlatform(page);
  let reads = 0;
  let failing = false;
  await page.route(`**/runs/${RUN}`, (route) => {
    if (route.request().resourceType() === "document") return route.fallback();
    reads += 1;
    return failing
      ? route.fulfill({ status: 503, json: { error: "service unavailable" } })
      : route.fulfill({ json: platformResponse(route.request().url()).body });
  });
  await page.goto(`/runs/${RUN}`);
  await expect(page.getByRole("navigation", { name: "這次試跑的來源", exact: true })).toBeVisible();
  await page.locator('a[href="/policy"]').first().click();
  await expect(page.getByRole("heading", { name: "資料保存政策", exact: true })).toBeVisible();
  failing = true;
  await page.goBack();
  const header = page.locator(".run-workspace-header");
  await expect(header.getByRole("alert")).toContainText("這次試跑");
  await expect(page.getByRole("navigation", { name: "這次試跑的來源", exact: true })).toHaveCount(
    0,
  );
  const beforeRetry = reads;
  failing = false;
  await header.getByRole("button", { name: "再試一次", exact: true }).click();
  await expect(page.getByRole("navigation", { name: "這次試跑的來源", exact: true })).toBeVisible();
  await expect(page.locator("#run-heading")).toBeFocused();
  expect(reads).toBe(beforeRetry + 1);
});

for (const advanced of [false, true]) {
  test(`${advanced ? "advanced" : "general"} trace can retry a failed read without changing its URL context`, async ({
    page,
  }) => {
    await stubPlatform(page);
    let reads = 0;
    const offsets: string[] = [];
    const pattern = advanced ? `**/runs/${RUN}/trace?mode=advanced&*` : `**/runs/${RUN}/trace`;
    await page.route(pattern, (route) => {
      reads += 1;
      if (advanced) offsets.push(new URL(route.request().url()).searchParams.get("after")!);
      return reads === 1
        ? route.fulfill({ status: 403, json: { error: "read forbidden" } })
        : route.fulfill({ json: platformResponse(route.request().url()).body });
    });
    await page.goto(`/runs/${RUN}${advanced ? "?events=1000" : ""}`);
    const section = page.locator("#run-trace");
    await expect(section.getByRole("alert")).toContainText("無法讀取執行紀錄");
    await expect(section.getByRole("button", { name: "再試一次", exact: true })).toBeVisible();
    await section.getByRole("button", { name: "再試一次", exact: true }).click();
    await expect(section.getByRole("alert")).toHaveCount(0);
    await expect(page.locator("#run-trace-heading")).toBeFocused();
    await expect.poll(() => reads).toBe(2);
    if (advanced) expect(offsets).toEqual(["1000", "1000"]);
    else expect(new URL(page.url()).searchParams.get("events")).toBeNull();
  });
}

test("a failed live trace withdraws cached progress and cancellation until its state is readable", async ({
  page,
}) => {
  await stubPlatform(page);
  let reads = 0;
  await page.route(`**/runs/${RUN}/trace`, (route) => {
    reads += 1;
    return reads === 2
      ? route.fulfill({ status: 403, json: { error: "read forbidden" } })
      : route.fulfill({
          json: {
            ...(platformResponse(route.request().url()).body as object),
            status: reads === 1 ? "running" : "succeeded",
          },
        });
  });
  await page.goto(`/runs/${RUN}`);
  await expect(page.getByText("進行中：執行中", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "取消這次試跑", exact: true })).toBeVisible();
  const section = page.locator("#run-trace");
  await expect(section.getByRole("alert")).toContainText("無法讀取執行紀錄");
  await expect(page.getByText("進行中：執行中", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "取消這次試跑", exact: true })).toHaveCount(0);
  await section.getByRole("button", { name: "再試一次", exact: true }).click();
  await expect(section.getByRole("alert")).toHaveCount(0);
  await expect(section.getByText("執行狀態：", { exact: false })).toContainText("執行完成");
  expect(reads).toBe(3);
});

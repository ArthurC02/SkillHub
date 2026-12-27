import { expect, test, type Locator, type Page } from "@playwright/test";
import { SKILL, VERSION, TEST_CASE, RUN, platformResponse } from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

const OLDER = "22222222-2222-2222-2222-111111111111";
const WORKBENCH = "這個小工具的工作台";
const ROUTES = [
  { name: "source", path: `/skills/${SKILL}`, version: VERSION },
  { name: "files", path: `/skills/${SKILL}/files`, version: VERSION },
  { name: "version", path: `/skills/${SKILL}/versions/${OLDER}`, version: OLDER },
  {
    name: "test-list",
    path: `/lab/test-cases?skill=${SKILL}&version=${OLDER}`,
    version: OLDER,
  },
  {
    name: "test",
    path: `/lab/test-cases/${TEST_CASE}?version=${OLDER}`,
    version: OLDER,
    testCase: true,
  },
  {
    name: "dataset",
    path: `/lab/test-cases/${TEST_CASE}/datasets?version=${OLDER}`,
    version: OLDER,
    testCase: true,
  },
  {
    name: "preflight",
    path: `/skills/${SKILL}/test-cases/${TEST_CASE}/runs/new?version=${OLDER}`,
    version: OLDER,
    testCase: true,
  },
  { name: "run", path: `/runs/${RUN}`, version: OLDER, testCase: true },
  { name: "comparison", path: `/runs/${RUN}/compare`, version: OLDER, testCase: true },
  { name: "package", path: `/skills/${SKILL}/package?version=${OLDER}`, version: OLDER },
];

async function contextPlatform(page: Page, testCase = true) {
  await stubPlatform(page);
  const writes: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET") writes.push(request.url());
  });
  await page.route(`**/runs/${RUN}`, (route) => {
    if (route.request().isNavigationRequest()) return route.fallback();
    return route.fulfill({
      json: {
        ...(platformResponse(route.request().url()).body as object),
        skill_version_id: OLDER,
        test_case_id: testCase ? TEST_CASE : undefined,
      },
    });
  });
  await page.route("**/runs/preflight?*", (route) => {
    const body = platformResponse(route.request().url()).body as {
      summary: Record<string, unknown>;
    };
    return route.fulfill({
      json: { ...body, summary: { ...body.summary, skill_version_id: OLDER } },
    });
  });
  return writes;
}

async function tabTo(page: Page, target: Locator, maximum = 6) {
  for (let step = 0; step < maximum; step += 1) {
    await page.keyboard.press("Tab");
    if (await target.evaluate((element) => element === document.activeElement)) break;
  }
  await expect(target).toBeFocused();
}

async function focusedLinkIsVisible(link: Locator) {
  await expect(link).toBeFocused();
  await expect(link).toBeInViewport({ ratio: 1 });
  const position = await link.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    return {
      top: bounds.top,
      bottom: bounds.bottom,
      left: bounds.left,
      right: bounds.right,
      header: document.querySelector(".app-header")!.getBoundingClientRect().bottom,
      height: innerHeight,
      width: innerWidth,
    };
  });
  expect(position.top).toBeGreaterThanOrEqual(position.header);
  expect(position.bottom).toBeLessThanOrEqual(position.height);
  expect(position.left).toBeGreaterThanOrEqual(0);
  expect(position.right).toBeLessThanOrEqual(position.width);
}

async function tabWorkbench(page: Page) {
  const nav = page.getByRole("navigation", { name: WORKBENCH, exact: true });
  await expect(nav.getByRole("link")).toHaveCount(4);
  await page.getByRole("main").focus();
  await tabTo(page, nav.getByRole("link", { name: "總覽", exact: true }));
  for (const label of ["總覽", "檔案", "驗證", "版本與發佈"]) {
    await focusedLinkIsVisible(nav.getByRole("link", { name: label, exact: true }));
    if (label !== "版本與發佈") await page.keyboard.press("Tab");
  }
  for (const label of ["驗證", "檔案", "總覽"]) {
    await page.keyboard.press("Shift+Tab");
    await focusedLinkIsVisible(nav.getByRole("link", { name: label, exact: true }));
  }
  for (const label of ["檔案", "驗證", "版本與發佈"]) {
    await page.keyboard.press("Tab");
    await focusedLinkIsVisible(nav.getByRole("link", { name: label, exact: true }));
  }
  return nav;
}

for (const width of [375, 1280]) {
  for (const route of ROUTES) {
    test(`the ${route.name} workbench reaches every view by Tab and keeps version context at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      const writes = await contextPlatform(page);
      await page.goto(route.path);
      const nav = await tabWorkbench(page);
      await expect(nav.getByRole("link", { name: "驗證", exact: true })).toHaveAttribute(
        "href",
        route.testCase
          ? `/lab/test-cases/${TEST_CASE}?version=${route.version}`
          : `/lab/test-cases?skill=${SKILL}&version=${route.version}`,
      );
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(`/skills/${SKILL}/versions/${route.version}`);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        route.version === OLDER ? "PDF Summariser v1" : "PDF Summariser v2",
      );
      expect(writes).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    });
  }

  test(`the versionless workbench keeps available views tabbable and explains its unavailable version at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const writes = await contextPlatform(page);
    await page.goto(`/lab/test-cases?skill=${SKILL}`);
    const nav = page.getByRole("navigation", { name: WORKBENCH, exact: true });
    await expect(nav.getByRole("link")).toHaveCount(3);
    await page.getByRole("main").focus();
    await tabTo(page, nav.getByRole("link", { name: "總覽", exact: true }));
    for (const label of ["總覽", "檔案", "驗證"]) {
      await focusedLinkIsVisible(nav.getByRole("link", { name: label, exact: true }));
      if (label !== "驗證") await page.keyboard.press("Tab");
    }
    for (const label of ["檔案", "總覽"]) {
      await page.keyboard.press("Shift+Tab");
      await focusedLinkIsVisible(nav.getByRole("link", { name: label, exact: true }));
    }
    for (const label of ["檔案", "驗證"]) {
      await page.keyboard.press("Tab");
      await focusedLinkIsVisible(nav.getByRole("link", { name: label, exact: true }));
    }
    const unavailable = nav.getByRole("button", { name: "版本與發佈", exact: true });
    await expect(unavailable).toBeDisabled();
    await expect(unavailable).toHaveAccessibleDescription(
      "確認版本後，可查看這版的驗證、打包與發佈。",
    );
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(`/lab/test-cases?skill=${SKILL}`);
    expect(writes).toEqual([]);
  });

  for (const hasTestCase of [true, false]) {
    test(`the run source with ${hasTestCase ? "a test case" : "version only"} returns by keyboard to its exact context at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      const writes = await contextPlatform(page, hasTestCase);
      await page.goto(`/runs/${RUN}`);
      await tabWorkbench(page);
      const source = page.getByRole("navigation", { name: "這次試跑的來源", exact: true });
      for (const label of hasTestCase
        ? ["來源小工具", "來源 Version", "來源測試題"]
        : ["來源小工具", "來源 Version"]) {
        await page.keyboard.press("Tab");
        await focusedLinkIsVisible(source.getByRole("link", { name: label, exact: true }));
      }
      if (!hasTestCase)
        await expect(source.getByRole("link", { name: "來源測試題", exact: true })).toHaveCount(0);
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(
        hasTestCase
          ? `/lab/test-cases/${TEST_CASE}?version=${OLDER}`
          : `/skills/${SKILL}/versions/${OLDER}`,
      );
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        hasTestCase ? "去重複列" : "PDF Summariser v1",
      );
      await page.goBack();
      await expect(page).toHaveURL(`/runs/${RUN}`);
      await expect(page.getByRole("main")).toBeFocused();
      await tabWorkbench(page);
      expect(writes).toEqual([]);
      await page.screenshot({ path: test.info().outputPath("run-context-return.png") });
    });
  }

  test(`run evidence navigation reaches sections and comparison by keyboard at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const writes = await contextPlatform(page);
    await page.goto(`/runs/${RUN}`);
    const rail = page.getByRole("complementary", { name: "試跑紀錄操作與區段導覽", exact: true });
    await expect(rail).toBeVisible();
    await page.getByRole("main").focus();
    await tabTo(page, rail.getByRole("link", { name: "任務判定", exact: true }), 50);
    for (const label of ["任務判定", "執行紀錄", "產出", "與另一個試跑比較"]) {
      await focusedLinkIsVisible(rail.getByRole("link", { name: label, exact: true }));
      if (label !== "與另一個試跑比較") await page.keyboard.press("Tab");
    }
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(`/runs/${RUN}/compare`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("試跑比較");
    await page.goBack();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("試跑結果");
    for (const [label, hash, heading] of [
      ["任務判定", "run-decision", "任務判定"],
      ["執行紀錄", "run-trace", "執行紀錄"],
      ["產出", "run-artifacts", "這次試跑的產出"],
    ]) {
      await rail.getByRole("link", { name: label, exact: true }).focus();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(`/runs/${RUN}#${hash}`);
      await expect(page.getByRole("heading", { name: heading, exact: true })).toBeInViewport();
    }
    expect(writes).toEqual([]);
    await page.screenshot({ path: test.info().outputPath("run-evidence-keyboard.png") });
  });
}

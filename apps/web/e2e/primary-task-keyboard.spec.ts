import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  SKILL,
  VERSION,
  TEST_CASE,
  ARTIFACT_ROW,
  PUBLISHER,
  PUBLICATION,
  platformResponse,
} from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

const CASES = [
  {
    name: "catalog",
    path: "/",
    labels: ["PDF Summariser", "Doc Splitter", "CSV Cleaner"],
    destination: `/skills/${SKILL}`,
    heading: "PDF Summariser",
  },
  {
    name: "search",
    path: "/?q=pdf%20摘要",
    labels: ["PDF Summariser", "Doc Splitter"],
    destination: `/skills/${SKILL}`,
    heading: "PDF Summariser",
  },
  {
    name: "version",
    path: `/skills/${SKILL}/versions/${VERSION}`,
    labels: ["驗證 v2", "加入 Bundle", "打包 v2"],
    destination: `/lab/test-cases?skill=${SKILL}&version=${VERSION}`,
    heading: "測試題",
  },
  {
    name: "testcase",
    path: `/lab/test-cases/${TEST_CASE}?version=${VERSION}`,
    labels: ["前往試跑前確認", "上傳檔案", "用這個版本試跑"],
    destination: `/skills/${SKILL}/test-cases/${TEST_CASE}/runs/new?version=${VERSION}`,
    heading: "執行前權限確認",
  },
  {
    name: "package",
    path: `/skills/${SKILL}/package?version=${VERSION}`,
    labels: [`下載 ${ARTIFACT_ROW.file_name}`, "回到這一版，繼續發佈", "在交付紀錄查看這一份"],
    destination: `/skills/${SKILL}/versions/${VERSION}`,
    heading: "PDF Summariser v2",
  },
  {
    name: "publication",
    path: `/skills/${SKILL}/versions/${VERSION}`,
    labels: [`/p/${PUBLISHER}/${PUBLICATION}`, "在發佈與交付中查看這一筆"],
    destination: `/p/${PUBLISHER}/${PUBLICATION}`,
    heading: "PDF Summariser",
  },
];

async function visibleAction(link: Locator) {
  await expect(link).toBeFocused();
  await expect(link).toBeInViewport({ ratio: 1 });
  const bounds = await link.evaluate((element) => ({
    top: element.getBoundingClientRect().top,
    header: document.querySelector(".app-header")!.getBoundingClientRect().bottom,
  }));
  expect(bounds.top).toBeGreaterThanOrEqual(bounds.header);
}

async function tabThroughActions(page: Page, links: Locator[]) {
  const handles = await Promise.all(links.map((link) => link.elementHandle()));
  expect(handles.length).toBeGreaterThan(0);
  const seen = links.map(() => false);
  try {
    await page.getByRole("main").focus();
    for (let step = 0; step < 90; step += 1) {
      await page.keyboard.press("Tab");
      const active = await page.evaluate(
        (elements) => ({
          body: document.activeElement === document.body,
          matches: elements.map((element) => element === document.activeElement),
        }),
        handles,
      );
      const focusedIndex = active.matches.indexOf(true);
      if (focusedIndex !== -1) {
        seen[focusedIndex] = true;
        await visibleAction(links[focusedIndex]);
      }
      if (active.body || seen.every(Boolean)) break;
    }
    expect(seen).toEqual(links.map(() => true));
  } finally {
    await Promise.all(handles.map((handle) => handle?.dispose()));
  }
}

async function reverseTo(page: Page, link: Locator) {
  for (let step = 0; step < 90; step += 1) {
    if (await link.evaluate((element) => element === document.activeElement)) break;
    await page.keyboard.press("Shift+Tab");
  }
  await visibleAction(link);
}

for (const width of [375, 1280]) {
  test(`tabbing to file upload keeps the focused action visible when the file list arrives at ${width}px`, async ({
    page,
  }) => {
    await stubPlatform(page);
    let release = () => {};
    const fileRead = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(`**/test-cases/${TEST_CASE}/datasets`, async (route) => {
      await fileRead;
      const response = platformResponse(route.request().url());
      await route.fulfill({ status: response.status, json: response.body });
    });
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/lab/test-cases/${TEST_CASE}?version=${VERSION}`);
    const save = page.getByRole("button", { name: "儲存 Rubric", exact: true });
    await expect(save).toBeEnabled();
    const upload = page.getByRole("link", { name: "上傳檔案", exact: true });
    try {
      await tabThroughActions(page, [upload]);
    } finally {
      release();
    }
    await expect(page.getByRole("button", { name: "刪除這個檔案", exact: true })).toBeVisible();
    await visibleAction(upload);
    await page.screenshot({ path: test.info().outputPath("late-file-read-keyboard.png") });
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(`/lab/test-cases/${TEST_CASE}/datasets?version=${VERSION}`);
    await expect(
      page.getByRole("heading", { level: 1, name: "去重複列 的 Dataset", exact: true }),
    ).toBeVisible();
  });

  for (const scenario of CASES) {
    test(`the ${scenario.name} primary task actions are tabbable and continue in context at ${width}px`, async ({
      page,
    }) => {
      await stubPlatform(page);
      await page.setViewportSize({ width, height: 900 });
      const writes: string[] = [];
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(String(error)));
      page.on("request", (request) => {
        if (
          request.method() !== "GET" &&
          !new URL(request.url()).pathname.endsWith("/search/reasons")
        )
          writes.push(new URL(request.url()).pathname);
      });
      await page.route(`**/skills/${SKILL}/versions/${VERSION}/packaging`, (route) =>
        route.fulfill({
          status: 201,
          json: {
            ...ARTIFACT_ROW,
            duplicate: false,
            target: route.request().postDataJSON().target,
            includes_test_cases: route.request().postDataJSON().include_test_cases,
          },
        }),
      );
      await page.goto(scenario.path);
      let area = page.getByRole("main");
      if (scenario.name === "version") area = page.locator(".version-continuation");
      if (scenario.name === "publication")
        area = page.getByRole("region", { name: "發佈", exact: true });
      if (scenario.name === "package") {
        const build = page.getByRole("button", { name: "建立下載套件", exact: true });
        await expect(build).toBeEnabled();
        await build.focus();
        await page.keyboard.press("Enter");
        await expect(
          page.getByRole("link", { name: `下載 ${ARTIFACT_ROW.file_name}`, exact: true }),
        ).toBeFocused();
        area = page.getByRole("heading", { name: "這次提交的打包結果", exact: true }).locator("..");
      }
      const links = scenario.labels.map((label) =>
        area.getByRole("link", { name: label, exact: true }),
      );
      for (const link of links) {
        await expect(link).toHaveCount(1);
        await expect(link).toBeVisible();
      }
      await tabThroughActions(page, links);
      await reverseTo(page, links[scenario.name === "package" ? 1 : 0]);
      await page.screenshot({ path: test.info().outputPath("primary-keyboard-action.png") });
      await page.keyboard.press("Enter");
      if (scenario.name === "testcase") {
        const next = page.getByRole("heading", { name: "下一步：試跑這個驗證設計", exact: true });
        await expect(next).toBeFocused();
        await expect(next).toBeInViewport();
        await page.keyboard.press("Tab");
        await expect(page.getByRole("link", { name: "用這個版本試跑", exact: true })).toBeFocused();
        await page.keyboard.press("Enter");
      }
      await expect(page).toHaveURL(scenario.destination);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(scenario.heading);
      expect(writes).toEqual(
        scenario.name === "package" ? [`/skills/${SKILL}/versions/${VERSION}/packaging`] : [],
      );
      expect(errors).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    });
  }
}

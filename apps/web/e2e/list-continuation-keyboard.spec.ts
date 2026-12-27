import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  SKILL,
  VERSION,
  TEST_CASE,
  RUN,
  OTHER_RUN,
  ARTIFACT,
  PUBLISHER,
  PUBLICATION,
  RUNS,
  platformResponse,
} from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

type Destination = { link: Locator; path: string; heading: string };
type Scenario =
  | "workspace"
  | "activity"
  | "library"
  | "runs"
  | "empty-workspace"
  | "empty-activity"
  | "empty-runs"
  | "older-workspace";
const SKILL_PATH = `/skills/${SKILL}`;
const VERSION_PATH = `${SKILL_PATH}/versions/${VERSION}`;
const CASE_PATH = `/lab/test-cases/${TEST_CASE}?version=${VERSION}`;
const PUBLICATION_PATH = `/workspace/downloads?publication=${PUBLISHER}%2F${PUBLICATION}`;

function named(area: Locator, label: string, path: string, heading: string): Destination {
  return { link: area.getByRole("link", { name: label, exact: true }), path, heading };
}

function workspaceDestinations(main: Locator, older = false): Destination[] {
  return [
    ...(older
      ? [".workspace-home-attention", ".workspace-home-grid"].map((selector) =>
          named(main.locator(selector), "全部活動", "/activity", "活動"),
        )
      : [
          named(main, "PDF Summariser", SKILL_PATH, "PDF Summariser"),
          named(main, "這次的版本", VERSION_PATH, "PDF Summariser v2"),
          named(main, "測試題", CASE_PATH, "去重複列"),
          named(main, "查看原因", `/runs/${OTHER_RUN}`, "試跑結果"),
        ]),
    named(main, "查看全部活動", "/activity", "活動"),
    named(main, "查看全部發佈", "/workspace/downloads", "發佈與交付"),
    named(main, "v2", VERSION_PATH, "PDF Summariser v2"),
    named(main, "管理發佈", PUBLICATION_PATH, "發佈與交付"),
    named(main, "打開資產庫", "/library", "資產庫"),
    { link: main.locator(".workspace-home-assets a"), path: SKILL_PATH, heading: "PDF Summariser" },
  ];
}

function activityDestinations(main: Locator): Destination[] {
  return [
    named(main, "PDF Summariser", SKILL_PATH, "PDF Summariser"),
    named(main.locator(".activity-context").nth(0), "精確版本", VERSION_PATH, "PDF Summariser v2"),
    named(main, "測試題", CASE_PATH, "去重複列"),
    named(main, "查看試跑紀錄", `/runs/${OTHER_RUN}`, "試跑結果"),
    named(main, "查看套件", `/workspace/downloads?artifact=${ARTIFACT}`, "發佈與交付"),
    named(main, "小工具", SKILL_PATH, "PDF Summariser"),
    named(main.locator(".activity-context").nth(1), "精確版本", VERSION_PATH, "PDF Summariser v2"),
    named(main, "查看發佈", PUBLICATION_PATH, "發佈與交付"),
  ];
}

function runDestinations(main: Locator): Destination[] {
  return [
    named(main, "活動", "/activity", "活動"),
    ...[OTHER_RUN, RUN].flatMap((id, index) => [
      named(
        main.locator("li.download-item").nth(index),
        "PDF Summariser",
        SKILL_PATH,
        "PDF Summariser",
      ),
      named(
        main.locator("li.download-item").nth(index),
        "這次的版本",
        VERSION_PATH,
        "PDF Summariser v2",
      ),
      named(main.locator("li.download-item").nth(index), "測試題", CASE_PATH, "去重複列"),
      named(main, index === 0 ? "查看原因" : "查看結果", `/runs/${id}`, "試跑結果"),
    ]),
    named(main, "回到工作區首頁", "/workspace", "繼續推進你的工作"),
    named(main, "查看跨來源活動", "/activity", "活動"),
  ];
}

function destinations(page: Page, scenario: Scenario): Destination[] {
  const main = page.getByRole("main");
  if (scenario === "workspace" || scenario === "older-workspace")
    return workspaceDestinations(main, scenario === "older-workspace");
  if (scenario === "activity") return activityDestinations(main);
  if (scenario === "runs") return runDestinations(main);
  if (scenario === "library") {
    const index = main.locator(".workspace-index");
    return [
      named(index, "工作區首頁", "/workspace", "繼續推進你的工作"),
      named(index, "下載紀錄", "/workspace/downloads", "發佈與交付"),
      named(index, "試跑活動", "/workspace/runs", "試跑活動"),
      named(index, "帳號", "/workspace/account", "帳號"),
      named(index, "資料保存政策", "/policy", "資料保存政策"),
    ];
  }
  if (scenario === "empty-activity") return [named(main, "前往資產庫", "/library", "資產庫")];
  if (scenario === "empty-runs")
    return [
      named(main, "活動", "/activity", "活動"),
      named(main, "測試題", "/lab/test-cases", "測試題"),
      named(main, "回到工作區首頁", "/workspace", "繼續推進你的工作"),
      named(main, "查看跨來源活動", "/activity", "活動"),
    ];
  return [
    named(main, "查看全部活動", "/activity", "活動"),
    named(main, "查看全部發佈", "/workspace/downloads", "發佈與交付"),
    named(main, "打開資產庫", "/library", "資產庫"),
    named(main, "探索 Catalog", "/", "探索能直接採用的 Agent 小工具"),
    named(main, "匯入套件", "/workspace/import", "匯入小工具"),
  ];
}

async function tabTo(page: Page, link: Locator, key = "Tab") {
  for (let step = 0; step < 90; step += 1) {
    if (await link.evaluate((element) => element === document.activeElement)) break;
    await page.keyboard.press(key);
  }
  await expect(link).toBeFocused();
  await expect
    .poll(() =>
      link.evaluate((element) => {
        const header = Math.max(
          0,
          document.querySelector(".app-header")!.getBoundingClientRect().bottom,
        );
        return Array.from(element.getClientRects())
          .filter((rect) => rect.width > 0 && rect.height > 0)
          .filter((rect) => {
            const hit = document.elementFromPoint(
              rect.x + rect.width / 2,
              rect.y + rect.height / 2,
            );
            return (
              rect.top < header ||
              rect.left < 0 ||
              rect.bottom > innerHeight ||
              rect.right > innerWidth ||
              hit === null ||
              !element.contains(hit)
            );
          })
          .map((rect) => ({
            label: element.textContent,
            top: rect.top,
            left: rect.left,
            bottom: rect.bottom,
            right: rect.right,
          }));
      }),
    )
    .toEqual([]);
}

async function stubListState(page: Page, scenario: Scenario) {
  await stubPlatform(page);
  if (scenario === "empty-workspace") {
    await page.route(/\/skills(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: { ...(platformResponse("/skills").body as object), skills: [], total: 0 },
      }),
    );
  }
  if (scenario.startsWith("empty-") && scenario !== "empty-activity") {
    await page.route("**/runs?*", (route) => route.fulfill({ json: { runs: [] } }));
  }
  if (scenario === "empty-activity") {
    await page.route("**/activity?*", (route) =>
      route.fulfill({ json: { ...(platformResponse("/activity").body as object), items: [] } }),
    );
  }
  if (scenario === "older-workspace") {
    await page.route("**/runs?*", (route) =>
      route.fulfill({
        json: {
          runs: Array.from({ length: 51 }, (_, index) => ({
            ...RUNS.runs[0],
            run_id: `older-${index}`,
          })),
        },
      }),
    );
  }
  await page.route(/\/runs\/[a-f0-9-]+(?:\/trace(?:\?.*)?)?$/, (route) => {
    if (route.request().isNavigationRequest()) return route.fallback();
    const id = new URL(route.request().url()).pathname.match(/\/runs\/([a-f0-9-]+)/)![1];
    const response = platformResponse(route.request().url());
    return route.fulfill({
      status: response.status,
      json: { ...(response.body as object), run_id: id },
    });
  });
}

const scenarios: Scenario[] = [
  "workspace",
  "activity",
  "library",
  "runs",
  "empty-workspace",
  "empty-activity",
  "empty-runs",
  "older-workspace",
];

for (const width of [375, 1280]) {
  for (const scenario of scenarios) {
    test(`${scenario} list continuations support keyboard tasks and browser return at ${width}px`, async ({
      page,
    }) => {
      await stubListState(page, scenario);
      const writes: string[] = [];
      const errors: string[] = [];
      page.on("request", (request) => {
        if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) writes.push(request.url());
      });
      page.on("pageerror", (error) => errors.push(String(error)));
      await page.setViewportSize({ width, height: 900 });
      const path = scenario.includes("workspace")
        ? "/workspace"
        : scenario.includes("runs")
          ? "/workspace/runs"
          : `/${scenario.replace("empty-", "")}`;
      await page.goto(path);
      const main = page.getByRole("main");
      const targets = destinations(page, scenario);
      for (const { link, path: target } of targets)
        await expect(link).toHaveAttribute("href", target);
      await expect(page.getByRole("link", { name: "Studio", exact: true })).toHaveCount(0);
      await expect(main.getByRole("link", { name: "繼續創作", exact: true })).toHaveCount(0);
      await main.focus();
      for (const { link } of targets) await tabTo(page, link);
      for (const { link } of [...targets].reverse()) await tabTo(page, link, "Shift+Tab");
      await page.screenshot({ path: test.info().outputPath("list-keyboard-continuation.png") });
      for (const { link, path: target, heading } of targets) {
        await main.focus();
        await tabTo(page, link);
        await page.keyboard.press("Enter");
        await expect(page).toHaveURL(`http://127.0.0.1:4173${target}`);
        await expect(
          main.getByRole("heading", { level: 1, name: heading, exact: true }),
        ).toBeVisible();
        if (target.startsWith("/runs/"))
          await expect(main.locator(".run-identity")).toContainText(target.split("/").at(-1)!);
        await page.goBack();
        await expect(page).toHaveURL(`http://127.0.0.1:4173${path}`);
        await expect(main).toBeFocused();
      }
      expect(writes).toEqual([]);
      expect(errors).toEqual([]);
    });
  }
}

import { expect, test } from "@playwright/test";
import { SKILL, VERSION, TEST_CASE } from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

const OLDER = "22222222-2222-2222-2222-111111111111";
const SCOPE = "檔案頁開啟讀取時的最新版本，可能與目前選擇的版本不同；可用瀏覽器上一頁回到原頁。";
const SOURCES = [
  {
    name: "historical version",
    path: `/skills/${SKILL}/versions/${OLDER}`,
    heading: "PDF Summariser v1",
    version: OLDER,
  },
  {
    name: "current version",
    path: `/skills/${SKILL}/versions/${VERSION}`,
    heading: "PDF Summariser v2",
    version: VERSION,
  },
  {
    name: "test case",
    path: `/lab/test-cases/${TEST_CASE}?version=${OLDER}`,
    heading: "去重複列",
    version: OLDER,
  },
  {
    name: "versionless list",
    path: `/lab/test-cases?skill=${SKILL}`,
    heading: "測試題",
    version: undefined,
  },
];

for (const width of [375, 1280]) {
  for (const source of SOURCES) {
    for (const outcome of source.name === "historical version" ? ["ready", "retry"] : ["ready"]) {
      test(`the ${source.name} files entry discloses latest scope and returns after ${outcome} at ${width}px`, async ({
        page,
      }) => {
        await stubPlatform(page);
        await page.setViewportSize({ width, height: 900 });
        const fileReads: string[] = [];
        const writes: string[] = [];
        let released = outcome === "ready";
        page.on("request", (request) => {
          if (request.method() !== "GET") writes.push(request.url());
          if (new URL(request.url()).pathname === `/api/skills/${SKILL}/files`)
            fileReads.push(request.url());
        });
        await page.route(`**/api/skills/${SKILL}/files`, (route) =>
          released
            ? route.fallback()
            : route.fulfill({ status: 503, json: { error: "service unavailable" } }),
        );
        await page.goto(source.path);
        await expect(
          page.getByRole("heading", { level: 1, name: source.heading, exact: true }),
        ).toBeVisible();
        const nav = page.getByRole("navigation", { name: "這個小工具的工作台", exact: true });
        const files = nav.getByRole("link", { name: "檔案", exact: true });
        await expect(files).toHaveAccessibleDescription(SCOPE);
        const scope = page.getByText(SCOPE, { exact: true });
        await expect(scope).toBeVisible();
        expect(await scope.evaluate((element) => element.closest("details"))).toBeNull();
        await files.focus();
        await expect(files).toBeInViewport({ ratio: 1 });
        await expect(scope).toBeInViewport({ ratio: 1 });
        await page.screenshot({
          path: test.info().outputPath("files-scope-before-navigation.png"),
        });
        await page.keyboard.press("Enter");
        await expect(page).toHaveURL(`/skills/${SKILL}/files`);
        await expect(page.getByRole("heading", { level: 1 })).toHaveText("SKILL.md 與檔案樹");
        if (outcome === "retry") {
          await expect(page.getByRole("alert")).toContainText("儲存的套件目前讀不到");
          await expect(
            page.getByRole("region", { name: "版本與掃描摘要", exact: true }),
          ).toHaveCount(0);
          released = true;
          const retry = page.getByRole("button", { name: "再試一次", exact: true });
          await retry.focus();
          await page.keyboard.press("Enter");
        }
        await expect(
          page.getByRole("region", { name: "版本與掃描摘要", exact: true }),
        ).toContainText("版本 v2");
        await expect(nav.getByRole("link", { name: "版本與發佈", exact: true })).toHaveAttribute(
          "href",
          `/skills/${SKILL}/versions/${VERSION}`,
        );
        expect(fileReads).toHaveLength(outcome === "retry" ? 2 : 1);
        expect(fileReads.every((url) => new URL(url).search === "")).toBe(true);
        await page.goBack();
        await expect(page).toHaveURL(source.path);
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(source.heading);
        await expect(page.getByRole("main")).toBeFocused();
        if (source.version) {
          await expect(nav.getByRole("link", { name: "版本與發佈", exact: true })).toHaveAttribute(
            "href",
            `/skills/${SKILL}/versions/${source.version}`,
          );
        } else {
          await expect(nav.getByRole("button", { name: "版本與發佈", exact: true })).toBeDisabled();
        }
        expect(writes).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
      });
    }
  }
}

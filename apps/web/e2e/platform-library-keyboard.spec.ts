import { expect, test, type Locator, type Page } from "@playwright/test";
import { SKILL, platformResponse } from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

async function tabTo(page: Page, target: Locator, key = "Tab") {
  for (let step = 0; step < 90; step += 1) {
    if (await target.evaluate((element) => element === document.activeElement)) break;
    await page.keyboard.press(key);
  }
  await expect(target).toBeFocused();
  await expect(target).toBeInViewport({ ratio: 1 });
  await expect(target).toBeVisible();
  await expect
    .poll(() =>
      target.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        return hit !== null && element.contains(hit);
      }),
    )
    .toBe(true);
}

async function library(page: Page, width: number, empty = false) {
  const writes: string[] = [];
  page.on("request", (request) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) writes.push(request.url());
  });
  await stubPlatform(page);
  if (empty) {
    await page.route("**/skills?*", (route) =>
      route.fulfill({
        json: { ...(platformResponse("/skills").body as object), skills: [], total: 0 },
      }),
    );
  }
  await page.setViewportSize({ width, height: 900 });
  await page.goto("/library");
  await expect(page.locator(".create-hub")).toBeVisible();
  await expect(page.getByRole("link", { name: "Studio", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "開始描述", exact: true })).toHaveCount(0);
  return writes;
}

async function activate(page: Page, path: string, heading: string) {
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(`http://127.0.0.1:4173${path}`);
  await expect(page.getByRole("heading", { level: 1, name: heading, exact: true })).toBeVisible();
}

async function backToLibrary(page: Page) {
  await page.goBack();
  await expect(page).toHaveURL(/\/library$/);
  await expect(page.getByRole("main")).toBeFocused();
}

const destinations = [
  { label: "工作台", path: "/workspace", heading: "繼續推進你的工作" },
  { label: "探索", path: "/", heading: "探索能直接採用的 Agent 小工具" },
  { label: "活動", path: "/activity", heading: "活動" },
  { label: "發佈", path: "/workspace/downloads", heading: "發佈與交付" },
];

for (const width of [375, 1280]) {
  for (const destination of destinations) {
    test(`global navigation reaches ${destination.label} and returns to the library at ${width}px`, async ({
      page,
    }) => {
      const writes = await library(page, width);
      await page.getByRole("button", { name: "登出", exact: true }).focus();
      const nav = page.getByRole("navigation", { name: "主要導覽" });
      const links = nav.getByRole("link");
      await expect(links).toHaveCount(5);
      for (let index = 0; index < 5; index += 1) await tabTo(page, links.nth(index));
      await tabTo(
        page,
        nav.getByRole("link", { name: destination.label, exact: true }),
        "Shift+Tab",
      );
      await activate(page, destination.path, destination.heading);
      await backToLibrary(page);
      await expect(nav.getByRole("link", { name: "資產庫", exact: true })).toHaveAttribute(
        "aria-current",
        "page",
      );
      expect(writes).toEqual([]);
    });
  }

  test(`skip, home and account links remain reachable in keyboard order at ${width}px`, async ({
    page,
  }) => {
    const writes = await library(page, width);
    const skip = page.getByRole("link", { name: "跳到主要內容", exact: true });
    await page.keyboard.press("Tab");
    await expect(skip).toBeFocused();
    await expect(skip).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("main")).toBeFocused();
    await tabTo(page, page.locator("a.app-title"), "Shift+Tab");
    await activate(page, "/", "探索能直接採用的 Agent 小工具");
    const footer = page.locator(".app-footer");
    await page.getByRole("main").focus();
    await tabTo(page, footer.getByRole("link", { name: "資料保存政策", exact: true }));
    await activate(page, "/policy", "資料保存政策");
    await page.goBack();
    await expect(page.getByRole("main")).toBeFocused();
    await tabTo(page, footer.getByRole("link", { name: "資料保存政策", exact: true }));
    await page.keyboard.press("Tab");
    await expect(footer.getByRole("link", { name: "帳號與刪除", exact: true })).toBeFocused();
    await activate(page, "/workspace/account", "帳號");
    await page.goBack();
    await expect(page).toHaveURL("http://127.0.0.1:4173/");
    await expect(page.getByRole("main")).toBeFocused();
    expect(writes).toEqual([]);
  });

  for (const empty of [true, false]) {
    test(`${empty ? "empty" : "filled"} library intake entries support keyboard navigation and return at ${width}px`, async ({
      page,
    }) => {
      const writes = await library(page, width, empty);
      const hub = page.locator(".create-hub");
      const intake = hub.getByRole("link", {
        name: empty ? "匯入小工具" : "匯入套件",
        exact: true,
      });
      const catalog = hub.getByRole("link", {
        name: empty ? "到目錄挑一個" : "從 Catalog 複製一份",
        exact: true,
      });
      await page.getByRole("main").focus();
      await tabTo(page, intake);
      await page.keyboard.press("Tab");
      await expect(catalog).toBeFocused();
      await page.keyboard.press("Shift+Tab");
      await expect(intake).toBeFocused();
      await activate(page, "/workspace/import", "匯入小工具");
      await backToLibrary(page);
      await tabTo(page, intake);
      await page.keyboard.press("Tab");
      await expect(catalog).toBeFocused();
      await page.screenshot({ path: test.info().outputPath("library-intake-keyboard.png") });
      await activate(page, "/", "探索能直接採用的 Agent 小工具");
      expect(writes).toEqual([]);
    });
  }

  test(`owned skill and validation entries preserve their task on return at ${width}px`, async ({
    page,
  }) => {
    const writes = await library(page, width);
    const card = page.locator(".skill-card-link").first();
    const validation = page.locator(".skill-card-validation").first();
    await page.getByRole("main").focus();
    await tabTo(page, card);
    await page.keyboard.press("Tab");
    await expect(validation).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(card).toBeFocused();
    await activate(page, `/skills/${SKILL}`, "PDF Summariser");
    await backToLibrary(page);
    await tabTo(page, card);
    await page.keyboard.press("Tab");
    await expect(validation).toBeFocused();
    await page.screenshot({ path: test.info().outputPath("library-validation-keyboard.png") });
    await activate(page, `/lab/test-cases?skill=${SKILL}`, "測試題");
    expect(writes).toEqual([]);
  });
}

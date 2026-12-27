import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  COMPARISON,
  OTHER_RUN,
  RUN,
  SKILL,
  SKILL_VERSIONS,
  VERSION,
  VERSION_DIFF,
} from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";
import { setOffline } from "./offline";

const DIFF_PATH = `/skills/${SKILL}/diff?from=${SKILL_VERSIONS.versions[1].version_id}&to=${VERSION}`;
const COMPARISON_PATH = `/runs/${RUN}/compare?against=${OTHER_RUN}`;

async function tabTo(page: Page, target: Locator) {
  for (let index = 0; index < 120; index++) {
    if (await target.evaluate((element) => element === document.activeElement)) break;
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
}

async function setup(page: Page, width: number) {
  const writes: string[] = [];
  const errors: string[] = [];
  page.on("request", (request) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) writes.push(request.url());
  });
  page.on("pageerror", (error) => errors.push(String(error)));
  await stubPlatform(page);
  await page.route(`**/runs/${RUN}/comparison?**`, (route) =>
    route.fulfill({ json: { ...COMPARISON, version_diff_url: DIFF_PATH } }),
  );
  await page.setViewportSize({ width, height: 900 });
  return () => {
    expect(writes).toEqual([]);
    expect(errors).toEqual([]);
  };
}

async function open(page: Page, caller: string) {
  await page.goto(
    caller === "comparison"
      ? COMPARISON_PATH
      : caller === "version"
        ? `/skills/${SKILL}/versions/${VERSION}`
        : `/skills/${SKILL}`,
  );
  if (caller === "history") {
    await page.getByRole("main").focus();
    const summary = page.getByText("每一版與它跟上一版的差異", { exact: true });
    await tabTo(page, summary);
    await page.keyboard.press("Enter");
    await tabTo(page, page.getByRole("button", { name: "與上一版比較", exact: true }));
    await page.keyboard.press("Enter");
  }
}

async function readableFocus(section: Locator) {
  await expect(section).toBeFocused();
  await expect
    .poll(() =>
      section.evaluate(
        (element) =>
          element.getBoundingClientRect().top -
          document.querySelector(".app-header")!.getBoundingClientRect().bottom,
      ),
    )
    .toBeGreaterThanOrEqual(0);
}

for (const width of [375, 1280]) {
  for (const caller of ["comparison", "version", "history"]) {
    test(`${caller} can recover its version diff by keyboard without leaving the task at ${width}px`, async ({
      page,
    }) => {
      const finish = await setup(page, width);
      const reads: string[] = [];
      let release: (() => void) | undefined;
      let received!: () => void;
      const retried = new Promise<void>((resolve) => (received = resolve));
      const held = new Promise<void>((resolve) => (release = resolve));
      await page.route(`**${DIFF_PATH}`, async (route) => {
        reads.push(new URL(route.request().url()).pathname + new URL(route.request().url()).search);
        if (reads.length === 2) {
          received();
          await held;
        }
        await route.fulfill({
          status: reads.length < 3 ? 503 : 200,
          json: reads.length < 3 ? { message: "temporary read failure" } : VERSION_DIFF,
        });
      });
      try {
        await open(page, caller);
        const source = page.url();
        const error = page.getByRole("alert").filter({ hasText: "暫時無法讀取版本差異" });
        await expect(error).toBeVisible();
        const retry = page.getByRole("button", { name: "再試一次", exact: true });
        await expect(retry).toBeVisible();
        const section = page.getByRole("region", { name: "版本差異", exact: true });
        await page.getByRole("main").focus();
        await tabTo(page, retry);
        await page.keyboard.press("Enter");
        await retried;
        await expect(section).toContainText("載入版本差異中");
        await readableFocus(section);
        await page.keyboard.press("Enter");
        expect(reads).toEqual([DIFF_PATH, DIFF_PATH]);
        release!();
        await expect(error).toBeVisible();
        await readableFocus(section);
        await tabTo(page, retry);
        await page.keyboard.press("Enter");
        await expect(section).toContainText("SKILL.md");
        await expect(section).toContainText("已修改");
        await expect(section).toContainText("未提供逐行差異");
        await expect(section.locator("code").first()).toBeInViewport({ ratio: 1 });
        await readableFocus(section);
        await expect(retry).toHaveCount(0);
        expect(reads).toEqual([DIFF_PATH, DIFF_PATH, DIFF_PATH]);
        await expect(page).toHaveURL(source);
        await page.screenshot({ path: test.info().outputPath("diff-recovered.png") });
        finish();
      } finally {
        release?.();
      }
    });
  }

  test(`an offline diff retry waits and resumes in the same comparison at ${width}px`, async ({
    page,
  }) => {
    const finish = await setup(page, width);
    let reads = 0;
    await page.route(`**${DIFF_PATH}`, (route) => {
      reads++;
      return route.fulfill({
        status: reads === 1 ? 503 : 200,
        json: reads === 1 ? { message: "temporary read failure" } : VERSION_DIFF,
      });
    });
    try {
      await open(page, "comparison");
      await expect(
        page.getByRole("alert").filter({ hasText: "暫時無法讀取版本差異" }),
      ).toBeVisible();
      const retry = page.getByRole("button", { name: "再試一次", exact: true });
      await expect(retry).toBeVisible();
      await page.getByRole("main").focus();
      await tabTo(page, retry);
      await setOffline(page, true);
      await page.keyboard.press("Enter");
      const section = page.getByRole("region", { name: "版本差異", exact: true });
      await expect(section).toContainText("等待連線以讀取版本差異");
      await readableFocus(section);
      expect(reads).toBe(1);
      await setOffline(page, false);
      await expect(section).toContainText("SKILL.md");
      await readableFocus(section);
      expect(reads).toBe(2);
      await expect(page).toHaveURL(`http://127.0.0.1:4173${COMPARISON_PATH}`);
      finish();
    } finally {
      await setOffline(page, false);
    }
  });
}

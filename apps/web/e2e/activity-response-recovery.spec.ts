import AxeBuilder from "./axe";
import { expect, test } from "@playwright/test";
import { ACTIVITY, RUN } from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

for (const stage of ["initial sources", "cached item", "next cursor", "unavailable sources"]) {
  test(`invalid activity ${stage} stays unknown and recovers through a read-only retry`, async ({
    page,
  }) => {
    await stubPlatform(page);
    await page.setViewportSize({ width: 375, height: 900 });
    let invalid = stage !== "cached item";
    let recovered = false;
    const cursors: Array<string | null> = [];
    const writes: string[] = [];
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (request) => {
      if (request.method() !== "GET") writes.push(request.url());
    });
    await page.route("**/me/activity?*", (route) => {
      const cursor = new URL(route.request().url()).searchParams.get("cursor");
      cursors.push(cursor);
      if (!recovered && invalid && stage === "initial sources")
        return route.fulfill({
          json: {
            ...ACTIVITY,
            sources: ["run", "evaluation", "creation", "packaging", "run"],
            items: [],
          },
        });
      if (!recovered && invalid && stage === "cached item")
        return route.fulfill({
          json: {
            ...ACTIVITY,
            items: [{ ...ACTIVITY.items[0], continuation: { kind: "run", run_id: "invalid-id" } }],
          },
        });
      if (!recovered && invalid && stage === "unavailable sources")
        return route.fulfill({
          status: 503,
          json: { complete: false, unavailable_sources: ["run", "unknown"], error: "unavailable" },
        });
      if (cursor)
        return route.fulfill({
          json: {
            ...ACTIVITY,
            next_cursor: recovered ? undefined : cursor,
            items: [
              {
                ...ACTIVITY.items[0],
                source_id: RUN,
                summary: "較早且已確認的試跑",
                continuation: { kind: "run", run_id: RUN },
              },
            ],
          },
        });
      return route.fulfill({
        json: { ...ACTIVITY, next_cursor: stage === "next cursor" ? "older-page" : undefined },
      });
    });
    await page.goto("/activity");
    const main = page.getByRole("main");
    const rows = main.locator(".activity-list > li");
    if (stage === "cached item") {
      await expect(rows).toHaveCount(3);
      await page.getByRole("link", { name: "資料保存政策", exact: true }).first().click();
      await expect(page.getByRole("heading", { name: "資料保存政策", exact: true })).toBeVisible();
      invalid = true;
      await page.goBack();
    } else if (stage === "next cursor") {
      await expect(rows).toHaveCount(3);
      await main.getByRole("button", { name: "載入更多活動", exact: true }).click();
    }
    await expect(main.getByRole("alert")).toContainText(
      stage === "next cursor" ? "尚未讀完" : "暫時無法讀取Workspace 活動。",
    );
    await expect(rows).toHaveCount(stage === "next cursor" ? 3 : 0);
    await expect(main.getByRole("heading", { name: "目前沒有活動", exact: true })).toHaveCount(0);
    await expect(main.getByRole("definition")).toHaveCount(0);
    await expect(main).not.toContainText("已載入全部活動");
    await expect(main).not.toContainText("未能讀取：");
    const beforeRetry = cursors.length;
    recovered = true;
    await main.getByRole("button", { name: "再試一次", exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(main.getByRole("alert")).toHaveCount(0);
    await expect(rows).toHaveCount(stage === "next cursor" ? 4 : 3);
    await expect(page.locator("#activity-heading")).toBeFocused();
    await expect(main.getByRole("definition").first()).toHaveText("5 / 5");
    expect(cursors.slice(beforeRetry)).toEqual([stage === "next cursor" ? "older-page" : null]);
    expect(writes).toEqual([]);
    expect(errors).toEqual([]);
    expect((await new AxeBuilder({ page }).include("main").analyze()).violations).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({
      path: test.info().outputPath("activity-response-recovery-phone.png"),
      fullPage: true,
    });
  });
}

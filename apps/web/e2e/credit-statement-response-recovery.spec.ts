import AxeBuilder from "./axe";
import { expect, test } from "@playwright/test";
import { CREDIT_STATEMENT } from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

const ENTRY = {
  id: "c1111111-1111-4111-8111-111111111111",
  kind: "grant",
  label: "已確認的點數紀錄",
  delta_credits: 40,
  estimated: false,
  created_at: "2026-08-17T09:00:00Z",
};

for (const stage of ["initial", "cached", "next page"]) {
  test(`an invalid ${stage} credit statement explains its scope and recovers without a write`, async ({
    page,
  }) => {
    await stubPlatform(page);
    await page.setViewportSize({ width: 375, height: 900 });
    let recovered = false;
    let invalid = stage === "initial";
    const cursors: Array<string | null> = [];
    const writes: string[] = [];
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (request) => {
      if (request.method() !== "GET") writes.push(request.url());
    });
    await page.route("**/me/credits/entries**", (route) => {
      const cursor = new URL(route.request().url()).searchParams.get("before");
      cursors.push(cursor);
      if (!recovered && invalid)
        return route.fulfill({
          json:
            stage === "initial"
              ? { note: CREDIT_STATEMENT.note }
              : { ...CREDIT_STATEMENT, entries: [{ ...ENTRY, delta_credits: "40" }] },
        });
      if (!recovered && cursor)
        return route.fulfill({
          json: {
            ...CREDIT_STATEMENT,
            entries: [
              { ...ENTRY, id: "c2222222-2222-4222-8222-222222222222", label: "無法確認的分頁" },
            ],
            next_before: cursor,
          },
        });
      return route.fulfill({
        json: {
          ...CREDIT_STATEMENT,
          entries:
            stage === "initial"
              ? []
              : [
                  {
                    ...ENTRY,
                    ...(cursor
                      ? {
                          id: "c2222222-2222-4222-8222-222222222222",
                          label: "較早的點數紀錄",
                          delta_credits: -25,
                          kind: "adjustment",
                        }
                      : {}),
                  },
                ],
          next_before: stage === "next page" && !cursor ? "opaque /?=&下一頁" : undefined,
        },
      });
    });
    await page.goto("/workspace/account");
    const statement = page.getByRole("region", { name: "點數紀錄", exact: true });
    const rows = statement.locator(".download-list > li");
    if (stage === "cached") {
      await expect(statement).toContainText("已確認的點數紀錄");
      await page.getByRole("link", { name: "資料保存政策", exact: true }).first().click();
      await expect(page.getByRole("heading", { name: "資料保存政策", exact: true })).toBeVisible();
      invalid = true;
      await page.goBack();
    } else if (stage === "next page") {
      await expect(rows).toHaveCount(1);
      await statement.getByRole("button", { name: "載入更早的紀錄", exact: true }).click();
    }
    await expect(statement.getByRole("alert")).toContainText(
      stage === "next page" ? "尚未讀完" : "暫時無法讀取點數紀錄。",
    );
    await expect(rows).toHaveCount(stage === "next page" ? 1 : 0);
    await expect(statement).not.toContainText("無法確認的分頁");
    await expect(statement).not.toContainText("目前沒有可顯示的點數紀錄。");
    await expect(page.getByRole("region", { name: "點數餘額", exact: true })).toContainText(
      "目前餘額 120 點",
    );
    await expect(
      statement.getByRole("button", { name: "載入更早的紀錄", exact: true }),
    ).toHaveCount(0);
    const beforeRetry = cursors.length;
    recovered = true;
    await statement.getByRole("button", { name: "再試一次", exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(statement.getByRole("alert")).toHaveCount(0);
    await expect(page.locator("#account-credits-heading")).toBeFocused();
    if (stage === "initial") await expect(statement).toContainText("目前沒有可顯示的點數紀錄。");
    else await expect(rows).toHaveCount(stage === "next page" ? 2 : 1);
    await expect(statement).toContainText("花了多少，以這裡為準。");
    expect(cursors.slice(beforeRetry)).toEqual([
      stage === "next page" ? "opaque /?=&下一頁" : null,
    ]);
    expect(writes).toEqual([]);
    expect(errors).toEqual([]);
    expect((await new AxeBuilder({ page }).include("main").analyze()).violations).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({
      path: test.info().outputPath("credit-statement-response-phone.png"),
      fullPage: true,
    });
  });
}

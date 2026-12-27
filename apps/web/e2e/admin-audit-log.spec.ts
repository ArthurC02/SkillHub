import { expect, test } from "@playwright/test";
import { ADMIN_AUDIT_LOG, ADMIN_COST_STATISTICS } from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

test("unreadable audit actors withdraw claims and recover without a write", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 375, height: 900 });
  await stubPlatform(page);
  let readable = false;
  const writes: string[] = [];
  page.on("request", (request) => {
    if (["POST", "PUT", "DELETE"].includes(request.method())) writes.push(request.url());
  });
  await page.route("**/admin/audit-log?*", (route) =>
    route.fulfill({
      json: readable
        ? ADMIN_AUDIT_LOG
        : { events: [{ ...ADMIN_AUDIT_LOG.events[0], actor_kind: "future-actor" }] },
    }),
  );
  await page.goto("/admin/audit-log");
  const main = page.locator("main");
  await expect(main.getByRole("alert")).toContainText("暫時無法讀取動作紀錄");
  await expect(main.locator("table")).toHaveCount(0);
  await expect(main.getByText("平台自動", { exact: true })).toHaveCount(0);
  await expect(main.getByText("動作紀錄：0 筆。", { exact: true })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("audit-unknown-actor-phone.png") });
  readable = true;
  await main.getByRole("button", { name: "再試一次", exact: true }).click();
  await expect(main.locator("tbody tr")).toHaveCount(2);
  await expect(main.getByRole("alert")).toHaveCount(0);
  await expect(main.getByRole("button", { name: "重新整理", exact: true })).toBeVisible();
  expect(writes).toEqual([]);
});

for (const view of ["audit", "cost"] as const) {
  test(`unknown record labels keep the ${view} page readable`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 900 });
    await stubPlatform(page);
    if (view === "audit") {
      await page.route("**/admin/audit-log?*", (route) =>
        route.fulfill({
          json: {
            events: [
              { ...ADMIN_AUDIT_LOG.events[0], action: "constructor", resource_type: "__proto__" },
            ],
          },
        }),
      );
    } else {
      await page.route("**/admin/cost-statistics", (route) =>
        route.request().resourceType() === "document"
          ? route.fallback()
          : route.fulfill({
              json: { statistics: [{ ...ADMIN_COST_STATISTICS.statistics[1], kind: "__proto__" }] },
            }),
      );
    }
    await page.goto(view === "audit" ? "/admin/audit-log" : "/admin/cost-statistics");
    const main = page.locator("main");
    await expect(main.locator("tbody tr")).toHaveCount(1);
    if (view === "audit") {
      await expect(main.locator('tbody [data-label="動作"]')).toHaveText("constructor");
      await expect(main.locator('tbody [data-label="對象"]')).toContainText("__proto__");
      await expect(main.locator('tbody [data-label="對象"]')).toContainText(
        "f1111111-1111-4111-8111-111111111111",
      );
    } else {
      await expect(main.locator('tbody [data-label="種類"]')).toHaveText("__proto__");
      await expect(main.locator('tbody [data-label="樣本數"]')).toHaveText("40");
      await expect(main.locator('tbody [data-label="最大"]')).toHaveText("$0.0090");
    }
    await expect(main.getByRole("button", { name: "重新整理", exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`unknown-${view}-labels-phone.png`) });
  });
}

test("the audit log continues on a stable cursor without repeating the first page", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 900 });
  await stubPlatform(page);
  const cursor = "2026-09-10T08:00:00Z_50";
  await page.route(/\/admin\/audit-log\?/, (route) => {
    const url = new URL(route.request().url());
    expect(url.searchParams.get("limit")).toBe("50");
    if (url.searchParams.has("cursor")) {
      expect(url.searchParams.get("cursor")).toBe(cursor);
      expect(url.searchParams.has("offset")).toBe(false);
      return route.fulfill({ json: { events: [ADMIN_AUDIT_LOG.events[1]] } });
    }
    return route.fulfill({
      json: {
        events: Array.from({ length: 50 }, (_, index) => ({
          ...ADMIN_AUDIT_LOG.events[0],
          resource_id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
        })),
        next_cursor: cursor,
      },
    });
  });

  await page.goto("/admin/audit-log");
  await expect(page.locator("tbody tr")).toHaveCount(50);
  await page.getByRole("button", { name: "載入更多" }).click();
  await expect(page.locator("tbody tr")).toHaveCount(51);
  await expect(page.getByRole("button", { name: "載入更多" })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

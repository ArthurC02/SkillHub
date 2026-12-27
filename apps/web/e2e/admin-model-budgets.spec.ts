import { expect, test } from "@playwright/test";
import { ADMIN_MODEL_BUDGETS } from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

for (const action of ["adjust", "restore"]) {
  test(`an outdated timeout range repairs by ${action} without changing the stored value early`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 375, height: 900 });
    await stubPlatform(page);
    let budget = { ...ADMIN_MODEL_BUDGETS.budgets[0], seconds: 131 as number | null };
    let writes = 0;
    await page.route("**/admin/model-budgets", (route) => {
      if (route.request().isNavigationRequest()) return route.fallback();
      return route.fulfill({ json: { budgets: [budget] } });
    });
    await page.route("**/admin/model-budgets/judge-run", (route) => {
      writes++;
      expect(route.request().method()).toBe(action === "adjust" ? "PUT" : "DELETE");
      expect(route.request().postDataJSON()).toEqual(
        action === "adjust"
          ? { seconds: 130, reason: "review current bounds" }
          : { reason: "review current bounds" },
      );
      budget = { ...budget, seconds: action === "adjust" ? 130 : null };
      return action === "adjust" ? route.fulfill({ json: budget }) : route.fulfill({ status: 204 });
    });
    await page.goto("/admin/model-budgets");
    await expect(
      page.getByText("已儲存：131 秒（超出目前可設定範圍）", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("原設定已超出目前可設定範圍。請調整秒數或恢復程式預設。", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText("目前：131 秒（已調整）", { exact: true })).toHaveCount(0);
    await page.locator("#admin-budget-judge-run-set summary").click();
    const input = page.locator("#admin-budget-judge-run-seconds");
    await expect(input).toHaveValue("131");
    await page.locator("#admin-budget-judge-run-note").fill("review current bounds");
    await expect(
      page.getByRole("button", { name: "改 評估判定 的秒數", exact: true }),
    ).toBeDisabled();
    expect(writes).toBe(0);
    if (action === "adjust") {
      await input.fill("130");
      await page.getByRole("button", { name: "改 評估判定 的秒數", exact: true }).click();
    } else {
      await page.locator("#admin-budget-judge-run-clear summary").click();
      await page.locator("#admin-budget-judge-run-clear-note").fill("review current bounds");
      await page.getByRole("button", { name: "把 評估判定 改回預設", exact: true }).click();
    }
    const result = page.locator("#admin-budget-result");
    await expect(result).toContainText(
      action === "adjust" ? "目前顯示設定 130 秒" : "目前顯示程式預設 130 秒",
    );
    await expect(result).toHaveClass(/notice-success/);
    await expect(result).toBeFocused();
    await expect
      .poll(() =>
        result.evaluate((element) => {
          const bounds = element.getBoundingClientRect();
          const header = Math.max(
            0,
            document.querySelector(".app-header")!.getBoundingClientRect().bottom,
          );
          return bounds.top >= header && bounds.bottom <= innerHeight;
        }),
      )
      .toBe(true);
    await expect(
      page.getByText("原設定已超出目前可設定範圍。請調整秒數或恢復程式預設。", { exact: true }),
    ).toHaveCount(0);
    expect(writes).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: info.outputPath(`timeout-range-${action}-phone.png`) });
  });
}

test("a changed timeout range does not confirm an out of range write as the next call value", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 375, height: 900 });
  await stubPlatform(page);
  let changed = false;
  let writes = 0;
  await page.route("**/admin/model-budgets", (route) => {
    if (route.request().isNavigationRequest()) return route.fallback();
    return route.fulfill({
      json: {
        budgets: [
          {
            ...ADMIN_MODEL_BUDGETS.budgets[0],
            seconds: changed ? 100 : 90,
            default_seconds: changed ? 99 : 130,
            max_seconds: changed ? 99 : 130,
          },
        ],
      },
    });
  });
  await page.route("**/admin/model-budgets/judge-run", (route) => {
    expect(route.request().method()).toBe("PUT");
    expect(route.request().postDataJSON()).toEqual({
      seconds: 100,
      reason: "review current bounds",
    });
    writes++;
    changed = true;
    return route.fulfill({ json: { ...ADMIN_MODEL_BUDGETS.budgets[0], seconds: 100 } });
  });
  await page.goto("/admin/model-budgets");
  await page.locator("#admin-budget-judge-run-set summary").click();
  await page.locator("#admin-budget-judge-run-seconds").fill("100");
  await page.locator("#admin-budget-judge-run-note").fill("review current bounds");
  await page.getByRole("button", { name: "改 評估判定 的秒數", exact: true }).click();
  const result = page.locator("#admin-budget-result");
  await expect(result).toContainText("重新讀取的設定 100 秒超出目前可設定範圍 1～99 秒");
  await expect(result).not.toContainText("下次呼叫平台會送出此值");
  await expect(result).not.toHaveClass(/notice-success/);
  await expect(
    page.getByText("已儲存：100 秒（超出目前可設定範圍）", { exact: true }),
  ).toBeVisible();
  await expect(page.locator("#admin-budget-judge-run-clear summary")).toBeVisible();
  expect(writes).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await result.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("timeout-range-changed-after-write-phone.png") });
});

for (const phase of ["initial", "refresh"]) {
  test(`unreadable timeout settings on ${phase} hide controls and recover without a write`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 375, height: 900 });
    await stubPlatform(page);
    let malformed = phase === "initial";
    let reads = 0;
    const writes: string[] = [];
    page.on("request", (request) => {
      if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) writes.push(request.url());
    });
    await page.route("**/admin/model-budgets", (route) => {
      if (route.request().isNavigationRequest()) return route.fallback();
      reads++;
      return route.fulfill({
        json: malformed
          ? {
              budgets: [
                ADMIN_MODEL_BUDGETS.budgets[0],
                { ...ADMIN_MODEL_BUDGETS.budgets[1], seconds: "8" },
              ],
            }
          : ADMIN_MODEL_BUDGETS,
      });
    });
    await page.goto("/admin/model-budgets");
    if (phase === "refresh") {
      await expect(page.getByText("目前：90 秒（已調整）", { exact: true })).toBeVisible();
      malformed = true;
      await page.getByRole("button", { name: "重新整理", exact: true }).click();
    }
    await expect(page.getByRole("alert")).toContainText("暫時無法讀取模型呼叫逾時");
    await expect(page.locator(".download-list")).toHaveCount(0);
    await expect(page.getByText("目前沒有可設定的模型呼叫。", { exact: true })).toHaveCount(0);
    await page.screenshot({ path: info.outputPath(`timeout-${phase}-unreadable-phone.png`) });
    malformed = false;
    await page.getByRole("button", { name: "再試一次", exact: true }).click();
    await expect(page.getByText("目前：90 秒（已調整）", { exact: true })).toBeVisible();
    await expect(page.locator(".download-item")).toHaveCount(2);
    await expect(page.getByRole("alert")).toHaveCount(0);
    expect(reads).toBe(phase === "initial" ? 2 : 3);
    expect(writes).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
}

test("restored timeout settings stay unconfirmed until a readable default arrives", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 375, height: 900 });
  await stubPlatform(page);
  let restored = false;
  let recover = false;
  let writes = 0;
  await page.route("**/admin/model-budgets", (route) => {
    if (route.request().isNavigationRequest()) return route.fallback();
    return route.fulfill({
      json: restored
        ? {
            budgets: [
              {
                ...ADMIN_MODEL_BUDGETS.budgets[1],
                kind: "judge-run",
                default_seconds: 120,
                max_seconds: 120,
                seconds: recover ? null : undefined,
              },
            ],
          }
        : ADMIN_MODEL_BUDGETS,
    });
  });
  await page.route("**/admin/model-budgets/judge-run", (route) => {
    expect(route.request().method()).toBe("DELETE");
    expect(route.request().postDataJSON()).toEqual({ reason: "restore the compiled default" });
    writes++;
    restored = true;
    return route.fulfill({ status: 204 });
  });
  await page.goto("/admin/model-budgets");
  await page.locator("#admin-budget-judge-run-clear summary").click();
  await page.locator("#admin-budget-judge-run-clear-note").fill("restore the compiled default");
  await page.getByRole("button", { name: "把 評估判定 改回預設", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("暫時無法讀取模型呼叫逾時");
  const result = page.locator("#admin-budget-result");
  await expect(result).toContainText("恢復預設請求已完成");
  await expect(result).toContainText("目前設定暫時無法重新讀取");
  await expect(result).not.toHaveClass(/notice-success/);
  await expect(page.locator(".download-list")).toHaveCount(0);
  recover = true;
  await page.getByRole("button", { name: "再試一次", exact: true }).click();
  await expect(result).toContainText("目前顯示程式預設 120 秒");
  await expect(result).not.toContainText("130 秒");
  await expect(result).toHaveClass(/notice-success/);
  await expect(page.getByText("目前：預設 120 秒", { exact: true })).toBeVisible();
  expect(writes).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await result.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("timeout-restored-current-default-phone.png") });
});

test("unknown record labels keep the timeout editor usable", async ({ page }, info) => {
  await page.setViewportSize({ width: 375, height: 900 });
  await stubPlatform(page);
  const writes: string[] = [];
  page.on("request", (request) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) writes.push(request.url());
  });
  await page.route("**/admin/model-budgets", (route) => {
    if (route.request().isNavigationRequest()) return route.fallback();
    return route.fulfill({
      json: { budgets: [{ ...ADMIN_MODEL_BUDGETS.budgets[0], kind: "constructor" }] },
    });
  });
  await page.goto("/admin/model-budgets");
  await expect(page.locator(".download-item strong")).toHaveText("constructor");
  await page.locator("#admin-budget-constructor-set summary").click();
  await expect(page.getByRole("textbox", { name: "秒數（1～130）" })).toHaveValue("90");
  await expect(page.getByRole("button", { name: "改 constructor 的秒數" })).toBeVisible();
  await expect(
    page.getByText("程式預設：130 秒；可設定範圍：1～130 秒。", { exact: true }),
  ).toBeVisible();
  expect(writes).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({
    path: info.outputPath("unknown-timeout-label-phone.png"),
    fullPage: false,
  });
});

import AxeBuilder from "./axe";
import { expect, test } from "@playwright/test";
import { CREDIT_BALANCE, ME } from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";
import { setOffline } from "./offline";

for (const damage of ["unavailable", "incomplete estimate"]) {
  test(`a new creation preserves its draft while ${damage} credit standing is reread`, async ({
    page,
  }) => {
    await stubPlatform(page);
    await page.setViewportSize({ width: 375, height: 900 });
    await page.route("**/me", (route) =>
      route.fulfill({ json: { ...ME, features: { generate_skill: true, creation_skill: true } } }),
    );
    const writes: string[] = [];
    await page.route("**/creation-sessions**", (route) => {
      if (route.request().method() === "POST") writes.push(route.request().url());
      return route.fulfill({
        json: new URL(route.request().url()).pathname.endsWith("/limits")
          ? {
              min_budget_credits: 130,
              max_budget_credits: 6500,
              max_steps: 20,
              max_tool_calls: 10,
              call_timeout_seconds: 120,
              session_timeout_seconds: 3600,
              retention_seconds: 604800,
            }
          : [],
      });
    });
    let phase = "initial";
    let reads = 0;
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/me/credits", async (route) => {
      reads++;
      if (phase === "held") await held;
      if (phase === "failed")
        return damage === "unavailable"
          ? route.fulfill({ status: 503, json: { error: "balance lookup failed" } })
          : route.fulfill({ json: { ...CREDIT_BALANCE, estimated_session: null } });
      return route.fulfill({ json: CREDIT_BALANCE });
    });
    try {
      await page.goto("/workspace/creations");
      await page.getByRole("button", { name: "＋ 開始新的創作", exact: true }).click();
      const composer = page.locator(".composer-dock");
      const submit = composer.getByRole("button", { name: "開始創作", exact: true });
      const message = composer.getByRole("textbox", { name: "想完成的任務" });
      const budget = composer.locator('input[name="creation-budget"][value="500"]');
      await composer
        .locator(".budget-picker label")
        .filter({ hasText: /^500 點$/ })
        .click();
      await expect(budget).toBeChecked();
      await expect(submit).toBeEnabled();
      await message.fill("保留這份尚未送出的摘要需求");
      const initialReads = reads;
      phase = "held";
      await composer.getByRole("button", { name: "重新確認點數", exact: true }).click();
      await expect.poll(() => reads).toBe(initialReads + 1);
      await expect(submit).toBeDisabled();
      await expect(composer.getByRole("status")).toHaveText("載入點數餘額中…");
      await expect(composer.locator(".creation-fact")).toHaveCount(0);
      await expect(message).toHaveValue("保留這份尚未送出的摘要需求");
      phase = "failed";
      release();
      await expect(composer.getByRole("alert")).toContainText("暫時無法讀取點數餘額。");
      await expect(submit).toBeDisabled();
      await expect(composer).not.toContainText("餘額不足");
      const retry = composer.getByRole("button", { name: "再試一次", exact: true });
      await retry.focus();
      await setOffline(page, true);
      await page.keyboard.press("Enter");
      await expect(composer.getByRole("status")).toContainText("等待連線以讀取點數餘額");
      await expect(composer.getByRole("alert")).toHaveCount(0);
      await expect(composer.locator(".loading-skeleton")).toHaveCount(0);
      await expect(page.locator("#creation-workspace")).toBeFocused();
      expect(reads).toBe(initialReads + 1);
      expect(writes).toEqual([]);
      await page.screenshot({
        path: test.info().outputPath("credit-standing-waiting-phone.png"),
        fullPage: true,
      });
      phase = "recovered";
      await setOffline(page, false);
      await expect(submit).toBeEnabled();
      await expect(composer).toContainText("餘額 120 點 · 這場約 30–65 點");
      await expect(message).toHaveValue("保留這份尚未送出的摘要需求");
      await expect(budget).toBeChecked();
      expect(reads).toBe(initialReads + 2);
      expect(writes).toEqual([]);
      expect((await new AxeBuilder({ page }).include("main").analyze()).violations).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    } finally {
      release();
      await setOffline(page, false);
    }
  });
}

test("an incomplete account balance remains unknown until an independent read-only retry", async ({
  page,
}) => {
  await stubPlatform(page);
  let recovered = false;
  const requests: string[] = [];
  await page.route("**/me/credits", (route) => {
    requests.push(route.request().method());
    return route.fulfill({ json: recovered ? CREDIT_BALANCE : { balance_credits: 120 } });
  });
  await page.goto("/workspace/account");
  const balance = page.getByRole("region", { name: "點數餘額", exact: true });
  await expect(balance.getByRole("alert")).toContainText("暫時無法讀取點數餘額。");
  await expect(balance).not.toContainText("目前餘額");
  await expect(page.getByRole("region", { name: "點數紀錄", exact: true })).toContainText(
    "目前沒有可顯示的點數紀錄。",
  );
  recovered = true;
  await balance.getByRole("button", { name: "再試一次", exact: true }).click();
  await expect(balance).toContainText("目前餘額 120 點");
  await expect(page.locator("#account-credits-heading")).toBeFocused();
  expect(requests).toEqual(["GET", "GET"]);
});

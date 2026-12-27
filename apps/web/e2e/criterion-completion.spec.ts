import AxeBuilder from "./axe";
import { expect, test, type Page } from "@playwright/test";
import { TEST_CASE, TEST_CASE_DRAFT, VERSION } from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

const originalText = "至少一筆資料通過";
const returnName = "回到新增驗收條件";
const expectedCheck = {
  kind: "each",
  values: ["資料甲", "資料乙"],
  children: [{ kind: "judge" }],
  at_least: 1,
};

async function open(page: Page, width: number, hold = false) {
  await stubPlatform(page);
  await page.setViewportSize({ width, height: width === 320 ? 568 : 900 });
  let current = structuredClone(TEST_CASE_DRAFT);
  const writes: unknown[] = [],
    errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/*", async (route) => {
    const request = route.request();
    if (["GET", "HEAD", "OPTIONS"].includes(request.method())) return route.fallback();
    const body = request.postDataJSON();
    writes.push(body);
    if (
      request.method() !== "POST" ||
      !new URL(request.url()).pathname.endsWith(`/test-cases/${TEST_CASE}/criteria`)
    ) {
      return route.fulfill({ status: 405, json: { error: "unexpected fixture write" } });
    }
    const id = `completion-${writes.length}`;
    if (hold && writes.length === 1) await held;
    current = {
      ...current,
      acceptance_criteria: [
        ...current.acceptance_criteria,
        {
          id,
          ...body,
          confirmed_at: null,
        },
      ],
    };
    return route.fulfill({ status: 201, json: current });
  });
  await page.route(`**/test-cases/${TEST_CASE}`, (route) =>
    route.request().isNavigationRequest() || route.request().method() !== "GET"
      ? route.fallback()
      : route.fulfill({ json: current }),
  );
  await page.goto(`/lab/test-cases/${TEST_CASE}?version=${VERSION}`);
  const text = page.getByRole("textbox", { name: "新增驗收條件", exact: true });
  const add = page.getByRole("button", { name: /^新增(?:中…)?$/ });
  const guide = page.getByRole("link", { name: returnName, exact: true });
  await expect(text).toHaveValue("");
  await text.fill(originalText);
  await expect(guide).toHaveCount(0);
  return { text, add, guide, writes, errors, release };
}

async function design(page: Page) {
  await page.getByText("自訂判定方式（選用）", { exact: true }).click();
  await expect(page.getByRole("link", { name: returnName, exact: true })).toHaveCount(0);
  await page.locator("#check-editor-root").selectOption("each");
  await page.getByRole("button", { name: "開始設計", exact: true }).click();
  await page.locator("#check-node-0-value-0").fill("資料甲");
  await page.getByRole("button", { name: "加一個值", exact: true }).click();
  await page.locator("#check-node-0-value-1").fill("資料乙");
  const picker = page.locator("#check-node-0-add");
  await picker.selectOption("judge");
  await picker.locator("..").getByRole("button", { name: "加入", exact: true }).click();
  await page.locator(".check-editor-outline button").first().click();
  await page.locator("#check-node-0-at-least").fill("1");
}

async function visibleText(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  const bounds = await page.locator("#new-criterion").evaluate((input: HTMLInputElement) => ({
    top: input.getBoundingClientRect().top,
    bottom: input.getBoundingClientRect().bottom,
    label: input.labels![0].getBoundingClientRect().top,
    header: document.querySelector(".app-header")!.getBoundingClientRect().bottom,
    height: innerHeight,
  }));
  expect(bounds.top).toBeGreaterThanOrEqual(bounds.header);
  expect(bounds.label).toBeGreaterThanOrEqual(bounds.header);
  expect(bounds.bottom).toBeLessThanOrEqual(bounds.height);
}

async function returned(page: Page, state: Awaited<ReturnType<typeof open>>, text = originalText) {
  await expect(state.text, "Return link must focus the criterion that will be added").toBeFocused();
  await expect(state.text).toHaveValue(text);
  await visibleText(page);
  expect(new URL(page.url()).searchParams.get("version")).toBe(VERSION);
  expect(new URL(page.url()).hash).toBe("#new-criterion");
}

async function saved(page: Page, state: Awaited<ReturnType<typeof open>>, check = true) {
  await expect(page.locator("#criterion-completion-1")).toHaveValue(originalText);
  expect(state.writes).toEqual([
    { source: "user", text: originalText, ...(check ? { check: expectedCheck } : {}) },
  ]);
  await expect(state.guide).toHaveCount(0);
  await expect(state.text).toHaveValue("");
  await expect(page.getByRole("status").filter({ hasText: "已新增驗收條件。" })).toBeVisible();
  expect(state.errors).toEqual([]);
}

for (const width of [320, 375, 1280]) {
  for (const activation of ["keyboard", "pointer"]) {
    test(`a completed optional check returns to adding its criterion by ${activation} at ${width}px`, async ({
      page,
    }) => {
      const state = await open(page, width);
      await design(page);
      await expect(state.add).toBeEnabled();
      await page.keyboard.press("Tab");
      await expect(page.getByRole("button", { name: "拿掉整個檢查", exact: true })).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(
        state.guide,
        "A completion link must follow the check editor in keyboard order",
      ).toBeFocused();
      await expect(state.guide).toBeInViewport({ ratio: 1 });
      await expect(state.guide.locator("..")).toContainText("檢查會隨驗收條件一起新增。");
      const axe = await new AxeBuilder({ page }).include("details p:has(a)").analyze();
      expect(axe.violations).toEqual([]);
      expect(axe.incomplete).toEqual([]);
      await page.screenshot({ path: test.info().outputPath("check-completion-link.png") });
      if (activation === "keyboard") await page.keyboard.press("Enter");
      else await state.guide.click();
      await returned(page, state);
      expect(state.writes).toEqual([]);
      await page.keyboard.press("Tab");
      await expect(state.add).toBeFocused();
      await expect(state.add).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: test.info().outputPath("criterion-ready-to-add.png") });
      await page.keyboard.press("Enter");
      await saved(page, state);
    });
  }

  test(`returning from an invalid check preserves validation and removing it restores the manual flow at ${width}px`, async ({
    page,
  }) => {
    const state = await open(page, width);
    await design(page);
    const threshold = page.locator("#check-node-0-at-least");
    await threshold.click();
    await threshold.press("ControlOrMeta+A");
    await threshold.pressSequentially("-");
    await expect(threshold).toHaveAttribute("aria-invalid", "true");
    await expect(state.add).toBeDisabled();
    await state.guide.click();
    await returned(page, state);
    await expect(state.add).toBeDisabled();
    await expect(state.text).toHaveAccessibleDescription(
      "檢查設計尚未確認可用，請查看下方的讀取狀態與節點提示。",
    );
    expect(state.writes).toEqual([]);
    await page.getByRole("button", { name: "拿掉整個檢查", exact: true }).click();
    await expect(state.guide).toHaveCount(0);
    await expect(state.add).toBeEnabled();
    await state.text.focus();
    await page.keyboard.press("Tab");
    await expect(state.add).toBeFocused();
    await page.keyboard.press("Enter");
    await saved(page, state, false);
  });

  test(`returning during submission keeps a newer criterion draft for its own add at ${width}px`, async ({
    page,
  }) => {
    const state = await open(page, width, true);
    try {
      await design(page);
      await state.guide.click();
      await returned(page, state);
      await state.add.click();
      await expect(state.add).toHaveText("新增中…");
      await expect(state.add).toBeDisabled();
      await state.guide.click();
      await returned(page, state);
      await expect(state.add).toBeDisabled();
      expect(state.writes).toEqual([{ source: "user", text: originalText, check: expectedCheck }]);
      await state.text.fill("下一條要新增的驗收條件");
      state.release();
      await expect(page.locator("#criterion-completion-1")).toHaveValue(originalText);
      await expect(state.text).toHaveValue("下一條要新增的驗收條件");
      await expect(state.guide).toHaveCount(1);
      await expect(state.add).toBeEnabled();
      await expect(page.getByRole("status").filter({ hasText: "已新增驗收條件。" })).toHaveText(
        "已新增驗收條件。目前欄位裡的草稿尚未新增。",
      );
      await state.add.click();
      await expect(page.locator("#criterion-completion-2")).toHaveValue("下一條要新增的驗收條件");
      expect(state.writes).toEqual([
        { source: "user", text: originalText, check: expectedCheck },
        { source: "user", text: "下一條要新增的驗收條件", check: expectedCheck },
      ]);
      await expect(state.guide).toHaveCount(0);
      expect(state.errors).toEqual([]);
    } finally {
      state.release();
    }
  });
}

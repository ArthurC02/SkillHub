import { expect, test, type Locator, type Page } from "@playwright/test";
import { TEST_CASE, TEST_CASE_DRAFT, VERSION } from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

async function paint(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
}

async function open(page: Page, width: number) {
  await stubPlatform(page);
  await page.setViewportSize({ width, height: width === 320 ? 568 : 900 });
  let draft = structuredClone(TEST_CASE_DRAFT);
  const writes: unknown[] = [],
    errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.route("**/*", (route) => {
    const request = route.request();
    if (["GET", "HEAD", "OPTIONS"].includes(request.method())) return route.fallback();
    const body = request.postDataJSON();
    writes.push(body);
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname.endsWith(`/test-cases/${TEST_CASE}/criteria`)
    ) {
      draft = {
        ...draft,
        acceptance_criteria: [
          ...draft.acceptance_criteria,
          {
            id: "threshold-saved",
            ...body,
            confirmed_at: null,
          },
        ],
      };
      return route.fulfill({ status: 201, json: draft });
    }
    return route.fulfill({ status: 405, json: { error: "unexpected fixture write" } });
  });
  await page.route(`**/test-cases/${TEST_CASE}`, (route) =>
    route.request().isNavigationRequest() || route.request().method() !== "GET"
      ? route.fallback()
      : route.fulfill({ json: draft }),
  );
  await page.goto(`/lab/test-cases/${TEST_CASE}?version=${VERSION}`);
  await page.getByText("自訂判定方式（選用）", { exact: true }).click();
  await page.locator("#new-criterion").fill("至少指定數量的資料通過");
  await page.locator("#check-editor-root").selectOption("each");
  await page.getByRole("button", { name: "開始設計", exact: true }).click();
  await page.locator("#check-node-0-value-0").fill("資料甲");
  await page.getByRole("button", { name: "加一個值", exact: true }).click();
  await page.locator("#check-node-0-value-1").fill("資料乙");
  const picker = page.locator("#check-node-0-add");
  await picker.selectOption("judge");
  await picker.locator("..").getByRole("button", { name: "加入", exact: true }).click();
  await page.locator(".check-editor-outline button").first().click();
  const field = page.getByRole("spinbutton", {
    name: "至少幾個值要通過（0 表示全部）",
    exact: true,
  });
  const add = page.getByRole("button", { name: "新增", exact: true });
  await expect(add).toBeEnabled();
  await paint(page);
  return { field, add, writes, errors };
}

async function typeNumber(field: Locator, text: string) {
  await field.click();
  await field.press("ControlOrMeta+A");
  if (text) await field.pressSequentially(text);
  else await field.press("Backspace");
}

async function submit(page: Page, state: Awaited<ReturnType<typeof open>>, threshold: number) {
  await state.add.click();
  await expect(page.locator("#criterion-threshold-saved")).toHaveValue("至少指定數量的資料通過");
  expect(state.writes).toEqual([
    {
      source: "user",
      text: "至少指定數量的資料通過",
      check: {
        kind: "each",
        values: ["資料甲", "資料乙"],
        children: [{ kind: "judge" }],
        ...(threshold === 0 ? {} : { at_least: threshold }),
      },
    },
  ]);
  expect(state.errors).toEqual([]);
  expect(new URL(page.url()).searchParams.get("version")).toBe(VERSION);
}

for (const width of [320, 1280]) {
  for (const raw of ["-", "1e", "", ".", "0.5", "-1", "1e309", "1e2", "3"]) {
    test(`Fan-Out threshold ${raw || "empty"} requires an explicit valid choice at ${width}px`, async ({
      page,
    }) => {
      const state = await open(page, width);
      await state.field.fill("1");
      await typeNumber(state.field, raw);
      await expect(
        state.field,
        "Invalid threshold must not become an automatic zero or positive value",
      ).toHaveAttribute("aria-invalid", "true");
      await expect(state.add).toBeDisabled();
      const problem = ["-1", "1e2", "3"].includes(raw)
        ? "至少通過數要在 0 到 2 之間"
        : "至少通過數必須是整數";
      await expect(state.field).toHaveAccessibleDescription(problem);
      if (["-1", "0.5", "1e2", "3"].includes(raw)) await expect(state.field).toHaveValue(raw);
      await page.keyboard.press("Tab");
      await expect(state.add).toBeDisabled();
      await page.locator(".check-editor-outline button").nth(1).click();
      await expect(state.field).toHaveCount(0);
      await expect(
        state.add,
        "An invalid threshold stays invalid while another node is selected",
      ).toBeDisabled();
      await page.locator(".check-editor-outline button").first().click();
      await expect(state.field).toHaveAttribute("aria-invalid", "true");
      await expect(state.field).toHaveAccessibleDescription(problem);
      expect(state.writes).toEqual([]);
      await state.field.focus();
      await paint(page);
      await page.screenshot({ path: test.info().outputPath("threshold-needs-correction.png") });
      await typeNumber(state.field, "0");
      await expect(state.field).toHaveAttribute("aria-invalid", "false");
      await expect(state.add).toBeEnabled();
      await submit(page, state, 0);
    });
  }

  for (const raw of ["default", "0", "1", "2", "1e0", "1.0"]) {
    test(`Fan-Out threshold ${raw} keeps its intended integer at ${width}px`, async ({ page }) => {
      const state = await open(page, width);
      if (raw !== "default") await typeNumber(state.field, raw);
      await expect(state.field).toHaveAttribute("aria-invalid", "false");
      expect(await state.field.evaluate((input: HTMLInputElement) => input.validity.valid)).toBe(
        true,
      );
      await expect(state.add).toBeEnabled();
      await submit(page, state, raw === "default" ? 0 : Number(raw));
    });
  }

  test(`editing a fixed-size check graph preserves measured nodes at ${width}px`, async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const observations: string[] = [];
      Object.assign(window, { checkNodeObservations: observations });
      const NativeObserver = window.ResizeObserver;
      window.ResizeObserver = class extends NativeObserver {
        observe(target: Element, options?: ResizeObserverOptions) {
          if (target.matches(".react-flow__node"))
            observations.push(target.getAttribute("data-id")!);
          super.observe(target, options);
        }
      };
    });
    const state = await open(page, width);
    const nodes = page.locator(".check-flow .react-flow__node");
    await expect(nodes).toHaveCount(2);
    const count = () =>
      page.evaluate(
        () =>
          (window as unknown as { checkNodeObservations: string[] }).checkNodeObservations.length,
      );
    const before = await count();
    expect(before).toBeGreaterThanOrEqual(2);
    await page.locator("#check-node-0-value-0").fill("更新的資料甲");
    await state.field.fill("2");
    await page.locator(".check-editor-outline button").nth(1).click();
    await page.locator(".check-editor-outline button").first().click();
    await paint(page);
    expect(
      await count(),
      "Editing labels and selections must not restart fixed-node measurement",
    ).toBe(before);
    await expect(nodes.first()).toContainText("更新的資料甲");
    await expect(page.locator(".check-flow .react-flow__edge-path")).toHaveCount(1);
    const sizes = await nodes.evaluateAll((elements) =>
      elements.map((element) => ({
        width: (element as HTMLElement).offsetWidth,
        height: (element as HTMLElement).offsetHeight,
      })),
    );
    expect(sizes).toEqual([
      { width: 200, height: 48 },
      { width: 200, height: 48 },
    ]);
    expect(state.errors).toEqual([]);
    expect(state.writes).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });

  test(`numeric feedback remains visible when typing at the viewport bottom at ${width}px`, async ({
    page,
  }) => {
    const state = await open(page, width);
    await state.field.fill("1");
    await state.field.focus();
    await state.field.evaluate((element) => {
      window.scrollTo(0, scrollY + element.getBoundingClientRect().bottom - innerHeight + 4);
    });
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.type("-");
    await expect(state.field).toHaveAttribute("aria-invalid", "true");
    await expect(state.add).toBeDisabled();
    await paint(page);
    const bounds = await state.field.evaluate((input: HTMLInputElement) => ({
      top: input.labels![0].getBoundingClientRect().top,
      fieldBottom: input.getBoundingClientRect().bottom,
      hintTop: document
        .getElementById(input.getAttribute("aria-describedby")!)!
        .getBoundingClientRect().top,
      hintBottom: document
        .getElementById(input.getAttribute("aria-describedby")!)!
        .getBoundingClientRect().bottom,
      header: document.querySelector(".app-header")!.getBoundingClientRect().bottom,
      height: innerHeight,
    }));
    expect(bounds.top).toBeGreaterThanOrEqual(bounds.header);
    expect(bounds.fieldBottom).toBeLessThanOrEqual(bounds.height);
    expect(bounds.hintTop).toBeGreaterThanOrEqual(bounds.header);
    expect(
      bounds.hintBottom,
      "Numeric correction feedback must remain on screen while typing",
    ).toBeLessThanOrEqual(bounds.height);
    await page.screenshot({ path: test.info().outputPath("threshold-visible-feedback.png") });
    await typeNumber(state.field, "1");
    await submit(page, state, 1);
  });
}

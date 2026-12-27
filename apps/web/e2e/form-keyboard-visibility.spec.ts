import { expect, test, type Page } from "@playwright/test";
import { SKILL, VERSION, TEST_CASE } from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

const scenarios = [
  { flow: "testcase-create", width: 320, height: 568 },
  { flow: "testcase-edit", width: 320, height: 568 },
  { flow: "testcase-edit", width: 375, height: 900 },
  { flow: "testcase-edit", width: 1280, height: 900 },
  { flow: "version-upload", width: 320, height: 568 },
];

async function open(page: Page, flow: string, width: number) {
  if (flow === "testcase-edit") {
    await page.goto(`/lab/test-cases/${TEST_CASE}?version=${VERSION}`);
    await expect(page.getByRole("button", { name: "儲存 Rubric", exact: true })).toBeEnabled();
  } else {
    await page.goto(`/skills/${SKILL}/versions/${VERSION}`);
    if (flow === "testcase-create") {
      await page.getByRole("link", { name: "驗證 v2", exact: true }).click();
      if (width <= 1024) await page.getByRole("link", { name: "建立測試題", exact: true }).click();
      await page.getByLabel("名稱", { exact: true }).fill("第一個手機驗證");
      await page.getByLabel("任務提示（User Prompt）", { exact: true }).fill("請整理這份 PDF。");
      await expect(page.getByRole("button", { name: "建立", exact: true })).toBeEnabled();
    } else {
      await expect(page.getByRole("button", { name: "上傳成新版本", exact: true })).toBeEnabled();
    }
  }
  await expect(page.locator(".app-header").getByText("tester", { exact: true })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

async function formValues(page: Page) {
  return page.locator("main input, main select, main textarea").evaluateAll((elements) =>
    elements.map((element) => {
      const control = element as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
      return { id: control.id, value: control.value };
    }),
  );
}

async function tabThrough(page: Page, direction: "Tab" | "Shift+Tab") {
  const tags = new Set<string>();
  let labelledControls = 0;
  let exited = false;
  for (let step = 0; step < 120; step++) {
    await page.keyboard.press(direction);
    const position = await page.evaluate(
      () =>
        new Promise<{
          inMain: boolean;
          tag: string;
          top: number;
          bottom: number;
          header: number;
          height: number;
          labels: { text: string; top: number; bottom: number }[];
        }>((resolve) =>
          requestAnimationFrame(() => {
            const active = document.activeElement!;
            const bounds = active.getBoundingClientRect();
            resolve({
              inMain: document.querySelector("main")!.contains(active),
              tag: active.tagName,
              top: bounds.top,
              bottom: bounds.bottom,
              header: document.querySelector(".app-header")!.getBoundingClientRect().bottom,
              height: innerHeight,
              labels:
                active instanceof HTMLInputElement ||
                active instanceof HTMLSelectElement ||
                active instanceof HTMLTextAreaElement
                  ? Array.from(active.labels ?? [], (label) => {
                      const rect = label.getBoundingClientRect();
                      return { text: label.textContent ?? "", top: rect.top, bottom: rect.bottom };
                    })
                  : [],
            });
          }),
        ),
    );
    if (!position.inMain) {
      exited = true;
      break;
    }
    tags.add(position.tag);
    expect(
      position.top,
      `${direction} ${position.tag} must clear the header`,
    ).toBeGreaterThanOrEqual(position.header);
    expect(
      position.bottom,
      `${direction} ${position.tag} must fit the viewport`,
    ).toBeLessThanOrEqual(position.height);
    labelledControls += position.labels.length;
    for (const label of position.labels) {
      expect(
        label.top,
        `${direction} label ${label.text} must clear the header`,
      ).toBeGreaterThanOrEqual(position.header);
      expect(
        label.bottom,
        `${direction} label ${label.text} must fit the viewport`,
      ).toBeLessThanOrEqual(position.height);
    }
  }
  expect(exited).toBe(true);
  expect(tags.has("INPUT")).toBe(true);
  expect(tags.has("BUTTON")).toBe(true);
  expect(labelledControls).toBeGreaterThan(0);
  return tags;
}

for (const { flow, width, height } of scenarios) {
  test(`${flow} fields stay visible in both keyboard directions at ${width}px`, async ({
    page,
  }) => {
    await stubPlatform(page);
    await page.setViewportSize({ width, height });
    const writes: string[] = [],
      errors: string[] = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.route("**/api/**", (route) => {
      if (["GET", "HEAD", "OPTIONS"].includes(route.request().method())) return route.fallback();
      writes.push(new URL(route.request().url()).pathname);
      return route.fulfill({ status: 405, json: { error: "unexpected fixture write" } });
    });
    await open(page, flow, width);
    const before = await formValues(page);
    const url = page.url();
    await page.getByRole("main").focus();
    for (const direction of ["Tab", "Shift+Tab"] as const) {
      const tags = await tabThrough(page, direction);
      if (flow.startsWith("testcase")) expect(tags.has("TEXTAREA")).toBe(true);
      if (flow === "testcase-edit") {
        expect(tags.has("SUMMARY")).toBe(true);
      }
    }
    expect(await formValues(page)).toEqual(before);
    expect(page.url()).toBe(url);
    expect(writes).toEqual([]);
    expect(errors).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    await page.screenshot({ path: test.info().outputPath("keyboard-return.png") });
    await page
      .locator("main input:not([type=hidden]):enabled, main select:enabled, main textarea:enabled")
      .last()
      .evaluate((element) => {
        window.scrollTo(0, 0);
        (element as HTMLElement).focus({ preventScroll: true });
        document
          .querySelector<HTMLInputElement>(".app-header input")!
          .focus({ preventScroll: true });
      });
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    await expect(page.locator(".app-header input")).toBeFocused();
    expect(
      await page.evaluate(() => scrollY),
      "A delayed reveal must preserve newer header focus",
    ).toBe(0);
  });
}

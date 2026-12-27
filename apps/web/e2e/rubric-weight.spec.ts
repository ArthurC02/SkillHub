import { expect, test, type Locator, type Page } from "@playwright/test";
import { TEST_CASE, TEST_CASE_DRAFT, VERSION } from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

const problem = "權重還不是完整數字，請補完，或清空後不設定權重。";

async function open(page: Page, width: number, weight: number | undefined) {
  await stubPlatform(page);
  await page.setViewportSize({ width, height: width === 320 ? 568 : 900 });
  let draft = {
    ...structuredClone(TEST_CASE_DRAFT),
    rubric: {
      ...TEST_CASE_DRAFT.rubric,
      items: TEST_CASE_DRAFT.rubric.items.map((item) => ({ ...item, weight })),
    },
  };
  const writes: unknown[] = [],
    errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.route("**/*", (route) => {
    const request = route.request();
    if (["GET", "HEAD", "OPTIONS"].includes(request.method())) return route.fallback();
    const body = request.postDataJSON();
    writes.push(body);
    if (
      request.method() === "PATCH" &&
      new URL(request.url()).pathname.endsWith(`/test-cases/${TEST_CASE}`)
    ) {
      draft = { ...draft, ...body };
      return route.fulfill({ json: draft });
    }
    return route.fulfill({ status: 405, json: { error: "unexpected fixture write" } });
  });
  await page.route(`**/test-cases/${TEST_CASE}`, (route) =>
    route.request().isNavigationRequest() || route.request().method() !== "GET"
      ? route.fallback()
      : route.fulfill({ json: draft }),
  );
  await page.goto(`/lab/test-cases/${TEST_CASE}?version=${VERSION}`);
  const field = page.locator("#rubric-weight-c1");
  const save = page.getByRole("button", { name: "儲存 Rubric", exact: true });
  await expect(save).toBeEnabled();
  return { writes, errors, field, save };
}

async function typeNumber(field: Locator, text: string) {
  await field.click();
  await field.press("ControlOrMeta+A");
  if (text) await field.pressSequentially(text);
  else await field.press("Backspace");
}

async function saved(page: Page, writes: unknown[], weight: number | undefined) {
  await expect(page.getByRole("status").filter({ hasText: "已儲存。" })).toBeVisible();
  expect(writes).toEqual([
    {
      rubric: {
        version: TEST_CASE_DRAFT.rubric!.version,
        items: [
          {
            id: "c1",
            text: TEST_CASE_DRAFT.rubric!.items[0].text,
            evidence_required: true,
            ...(weight === undefined ? {} : { weight }),
          },
        ],
      },
    },
  ]);
}

const attempts = [undefined, 2].flatMap((original) =>
  ["-", "1e", "1e309"].flatMap((raw) =>
    ["finish", "clear"].map((recovery) => ({ original, raw, recovery })),
  ),
);

for (const width of [320, 1280]) {
  for (const { original, raw, recovery } of attempts) {
    test(`incomplete weight ${raw} from ${original ?? "absent"} blocks saving and can ${recovery} at ${width}px`, async ({
      page,
    }) => {
      const state = await open(page, width, original);
      await typeNumber(state.field, raw);
      await expect(state.field).toHaveAttribute("aria-invalid", "true");
      await expect(state.field).toHaveAccessibleDescription(problem);
      await expect(page.getByText(problem, { exact: true })).toBeVisible();
      await page.keyboard.press("Tab");
      await state.save.click();
      await expect(state.field, "Saving incomplete input must return to its field").toBeFocused();
      expect(state.writes, "Incomplete weight must never be sent as an omitted weight").toEqual([]);
      await expect(page.getByRole("status").filter({ hasText: "已儲存。" })).toHaveCount(0);
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
      const bounds = await page.getByText(problem, { exact: true }).evaluate((element) => ({
        top: element.getBoundingClientRect().top,
        bottom: element.getBoundingClientRect().bottom,
        header: document.querySelector(".app-header")!.getBoundingClientRect().bottom,
        height: innerHeight,
      }));
      expect(bounds.top).toBeGreaterThanOrEqual(bounds.header);
      expect(bounds.bottom).toBeLessThanOrEqual(bounds.height);
      await page.screenshot({ path: test.info().outputPath("weight-incomplete.png") });
      if (recovery === "finish") await typeNumber(state.field, "0.5");
      else {
        await page.getByRole("button", { name: "清空權重", exact: true }).click();
        await expect(state.field).toBeFocused();
      }
      await expect(state.field).not.toHaveAttribute("aria-invalid", "true");
      await expect(page.getByText(problem, { exact: true })).toHaveCount(0);
      expect(
        await state.field.evaluate((element: HTMLInputElement) => element.validity.valid),
      ).toBe(true);
      await state.save.click();
      await saved(page, state.writes, recovery === "finish" ? 0.5 : undefined);
      expect(state.errors).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await page.screenshot({ path: test.info().outputPath("weight-recovered.png") });
    });
  }

  for (const text of ["", "0", "0.5", "-1", "1e2", "1e-2"]) {
    test(`optional weight ${text || "clear"} remains a valid number at ${width}px`, async ({
      page,
    }) => {
      const state = await open(page, width, 2);
      await typeNumber(state.field, text);
      expect(
        await state.field.evaluate((element: HTMLInputElement) => element.validity.valid),
        "Contract-valid weights must be valid in the editor",
      ).toBe(true);
      await expect(state.field).not.toHaveAttribute("aria-invalid", "true");
      await state.save.click();
      await saved(page, state.writes, text === "" ? undefined : Number(text));
      expect(state.errors).toEqual([]);
    });
  }
}

for (const raw of ["-", "1e"]) {
  test(`an absent weight with incomplete ${raw} remains an unsaved draft until explicitly cleared`, async ({
    page,
  }) => {
    const state = await open(page, 320, undefined);
    await typeNumber(state.field, raw);
    await expect(state.field).toHaveAttribute("aria-invalid", "true");
    let dialogs = 0;
    page.on("dialog", async (dialog) => {
      dialogs++;
      expect(dialog.message()).toBe(
        "有尚未儲存或確認的測試題變更。離開後，本頁未儲存的輸入不會保留。仍要離開？",
      );
      await dialog.dismiss();
    });
    await page.getByRole("link", { name: "回到這個小工具的測試題列表", exact: true }).click();
    await expect(state.field).toBeFocused();
    expect(dialogs).toBe(1);
    expect(new URL(page.url()).pathname).toBe(`/lab/test-cases/${TEST_CASE}`);
    await page.getByRole("button", { name: "清空權重", exact: true }).click();
    await page.getByRole("link", { name: "回到這個小工具的測試題列表", exact: true }).click();
    await expect(page).toHaveURL(/\/lab\/test-cases\?/);
    expect(dialogs).toBe(1);
    expect(state.writes).toEqual([]);
    expect(state.errors).toEqual([]);
  });
}

test("editing an incomplete weight removes a previous success receipt", async ({ page }) => {
  const state = await open(page, 320, undefined);
  await state.save.click();
  await saved(page, state.writes, undefined);
  await typeNumber(state.field, "-");
  await expect(page.getByRole("status").filter({ hasText: "已儲存。" })).toHaveCount(0);
  await state.save.click();
  await expect(state.field).toBeFocused();
  expect(state.writes).toHaveLength(1);
  expect(state.errors).toEqual([]);
});

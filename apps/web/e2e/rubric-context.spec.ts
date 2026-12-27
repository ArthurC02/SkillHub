import { expect, test, type Locator, type Page } from "@playwright/test";
import { TEST_CASE, TEST_CASE_DRAFT, VERSION } from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

const names = ["驗收條件：輸出的列數少於輸入", "驗收條件：沒有刪掉原始欄位"];
const explanation = "這一條的 rubric 說明（留空＝這條沒有 rubric）";

async function paint(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
}

async function open(page: Page, width: number, height: number, long = false) {
  await stubPlatform(page);
  await page.setViewportSize({ width, height });
  let draft = structuredClone(TEST_CASE_DRAFT);
  if (long) draft.acceptance_criteria[1].text = "保留原始欄位".repeat(250);
  const writes: { method: string; body: unknown }[] = [],
    errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.route("**/*", (route) => {
    const request = route.request();
    if (["GET", "HEAD", "OPTIONS"].includes(request.method())) return route.fallback();
    const body = request.postDataJSON();
    writes.push({ method: request.method(), body });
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
  await expect(page.getByRole("button", { name: "儲存 Rubric", exact: true })).toBeEnabled();
  await page.evaluate(() => document.fonts.ready);
  return { writes, errors, longName: `驗收條件：${draft.acceptance_criteria[1].text}` };
}

async function visibleField(field: Locator) {
  await expect(field).toBeFocused();
  await paint(field.page());
  const box = await field.evaluate((element) => {
    const control = element as HTMLInputElement | HTMLTextAreaElement;
    const bounds = control.getBoundingClientRect(),
      label = control.labels![0].getBoundingClientRect();
    return {
      top: bounds.top,
      bottom: bounds.bottom,
      labelTop: label.top,
      labelBottom: label.bottom,
      header: document.querySelector(".app-header")!.getBoundingClientRect().bottom,
      height: innerHeight,
    };
  });
  expect(box.top).toBeGreaterThanOrEqual(box.header);
  expect(box.bottom).toBeLessThanOrEqual(box.height);
  expect(box.labelTop).toBeGreaterThanOrEqual(box.header);
  expect(box.labelBottom).toBeLessThanOrEqual(box.height);
}

async function walkContexts(page: Page) {
  await page.getByRole("main").focus();
  for (const direction of ["Tab", "Shift+Tab"]) {
    const seen = new Set<string>();
    let exited = false;
    for (let step = 0; step < 120; step++) {
      await page.keyboard.press(direction);
      await paint(page);
      const focused = await page.evaluate(() => {
        const target = document.activeElement!;
        const group = target.closest("fieldset"),
          legend = group?.querySelector("legend");
        const name = legend?.textContent ?? "";
        return {
          inMain: document.querySelector("main")!.contains(target),
          id: target.id,
          name,
          top: legend?.getBoundingClientRect().top ?? 0,
          bottom: legend?.getBoundingClientRect().bottom ?? 0,
          fieldTop: target.getBoundingClientRect().top,
          fieldBottom: target.getBoundingClientRect().bottom,
          header: document.querySelector(".app-header")!.getBoundingClientRect().bottom,
          height: innerHeight,
        };
      });
      if (!focused.inMain) {
        exited = true;
        break;
      }
      if (!names.includes(focused.name)) continue;
      seen.add(focused.id);
      expect(
        focused.top,
        `${direction} criterion context must clear the header`,
      ).toBeGreaterThanOrEqual(focused.header);
      expect(focused.bottom).toBeLessThanOrEqual(focused.height);
      expect(focused.fieldTop).toBeGreaterThanOrEqual(focused.header);
      expect(focused.fieldBottom).toBeLessThanOrEqual(focused.height);
    }
    expect(exited).toBe(true);
    expect([...seen].sort()).toEqual(
      [
        "rubric-c1",
        "rubric-c2",
        "rubric-evidence-c1",
        "rubric-evidence-c2",
        "rubric-weight-c1",
        "rubric-weight-c2",
      ].sort(),
    );
  }
}

for (const [width, height] of [
  [320, 568],
  [375, 900],
  [1280, 900],
]) {
  test(`criterion-specific Rubric editing saves only the intended item at ${width}px`, async ({
    page,
  }) => {
    const state = await open(page, width, height);
    const first = page.getByRole("group", { name: names[0], exact: true });
    const second = page.getByRole("group", { name: names[1], exact: true });
    await expect(first).toHaveCount(1);
    await expect(second).toHaveCount(1);
    await second
      .getByRole("textbox", { name: explanation, exact: true })
      .fill("引出保留原始欄位的證據。");
    await second.getByRole("spinbutton", { name: "權重", exact: true }).fill("3");
    await second.getByRole("checkbox", { name: "要求引出原文", exact: true }).check();
    await page.getByLabel("Rubric 版本", { exact: true }).fill("review/v2");
    await expect(first.getByRole("textbox", { name: explanation, exact: true })).toHaveValue(
      "引出顯示列數變少的那一句。",
    );
    await expect(first.getByRole("spinbutton", { name: "權重", exact: true })).toHaveValue("2");
    await expect(first.getByRole("checkbox", { name: "要求引出原文", exact: true })).toBeChecked();
    expect(state.writes).toEqual([]);
    await page.getByRole("button", { name: "儲存 Rubric", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "已儲存。" })).toBeVisible();
    expect(state.writes).toEqual([
      {
        method: "PATCH",
        body: {
          rubric: {
            version: "review/v2",
            items: [
              { id: "c1", text: "引出顯示列數變少的那一句。", weight: 2, evidence_required: true },
              { id: "c2", text: "引出保留原始欄位的證據。", weight: 3, evidence_required: true },
            ],
          },
        },
      },
    ]);
    await expect(second.getByRole("textbox", { name: explanation, exact: true })).toHaveValue(
      "引出保留原始欄位的證據。",
    );
    expect(state.errors).toEqual([]);
    expect(new URL(page.url()).searchParams.get("version")).toBe(VERSION);
  });

  test(`Rubric context stays visible in both keyboard directions at ${width}px`, async ({
    page,
  }) => {
    const state = await open(page, width, height);
    for (const name of names)
      await expect(page.getByRole("group", { name, exact: true })).toHaveCount(1);
    await walkContexts(page);
    expect(state.writes).toEqual([]);
    expect(state.errors).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: test.info().outputPath("rubric-keyboard-context.png") });
  });

  test(`Rubric context fits at the viewport clearance boundary without moving oversized groups at ${width}px`, async ({
    page,
  }) => {
    const state = await open(page, width, height);
    const group = page.getByRole("group", { name: names[1], exact: true });
    await expect(group).toHaveCount(1);
    for (const overflow of [0, 1]) {
      const prepared = await group.evaluate((element, extra) => {
        const group = element as HTMLElement;
        document
          .querySelector<HTMLInputElement>(".app-header input")!
          .focus({ preventScroll: true });
        const clearance = parseFloat(getComputedStyle(group).scrollMarginTop),
          available = innerHeight - clearance;
        group.style.boxSizing = "border-box";
        group.style.height = `${available + extra}px`;
        const header = document.querySelector(".app-header")!.getBoundingClientRect().bottom;
        window.scrollTo(0, scrollY + group.getBoundingClientRect().top - header + 1);
        return { height: group.getBoundingClientRect().height, available, clearance, header };
      }, overflow);
      expect(prepared.clearance).toBeGreaterThan(prepared.header);
      expect(prepared.height).toBeCloseTo(prepared.available + overflow, 3);
      await paint(page);
      const before = await group
        .getByRole("textbox", { name: explanation, exact: true })
        .evaluate((element) => {
          (element as HTMLElement).focus({ preventScroll: true });
          return scrollY;
        });
      await paint(page);
      const after = await group.evaluate((element) => ({
        scroll: scrollY,
        top: element.querySelector("legend")!.getBoundingClientRect().top,
        header: document.querySelector(".app-header")!.getBoundingClientRect().bottom,
      }));
      if (overflow === 0)
        expect(
          after.top,
          "A fitting criterion context must clear the header",
        ).toBeGreaterThanOrEqual(after.header);
      else
        expect(after.scroll, "An oversized group must keep the existing field position").toBe(
          before,
        );
      await visibleField(group.getByRole("textbox", { name: explanation, exact: true }));
    }
    expect(state.writes).toEqual([]);
    expect(state.errors).toEqual([]);
  });

  test(`long criterion context preserves usable Rubric fields at ${width}px`, async ({ page }) => {
    const state = await open(page, width, height, true);
    const group = page.getByRole("group", { name: state.longName, exact: true });
    await expect(group).toHaveCount(1);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      "A long criterion must fit the page width",
    ).toBe(true);
    const size = await group.evaluate((element) => ({
      height: element.getBoundingClientRect().height,
      available:
        innerHeight - document.querySelector(".app-header")!.getBoundingClientRect().bottom,
    }));
    expect(size.height).toBeGreaterThan(size.available);
    const field = group.getByRole("textbox", { name: explanation, exact: true });
    await field.fill("保留長條件下的草稿");
    await visibleField(field);
    await page.keyboard.press("Tab");
    await visibleField(group.getByRole("spinbutton", { name: "權重", exact: true }));
    await page.keyboard.press("Tab");
    await visibleField(group.getByRole("checkbox", { name: "要求引出原文", exact: true }));
    await page.keyboard.press("Shift+Tab");
    await visibleField(group.getByRole("spinbutton", { name: "權重", exact: true }));
    await page.keyboard.press("Shift+Tab");
    await visibleField(field);
    await expect(field).toHaveValue("保留長條件下的草稿");
    expect(state.writes).toEqual([]);
    expect(state.errors).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await paint(page);
    await page.screenshot({ path: test.info().outputPath("long-rubric-context.png") });
  });

  test(`holding a pointer on a Rubric checkbox keeps the click target still at ${width}px`, async ({
    page,
  }) => {
    const state = await open(page, width, height);
    const group = page.getByRole("group", { name: names[1], exact: true });
    await expect(group).toHaveCount(1);
    await group.evaluate((element) => {
      document.querySelector<HTMLInputElement>(".app-header input")!.focus({ preventScroll: true });
      const header = document.querySelector(".app-header")!.getBoundingClientRect().bottom;
      window.scrollTo(0, scrollY + element.getBoundingClientRect().top - header + 24);
    });
    await paint(page);
    const checkbox = group.getByRole("checkbox", { name: "要求引出原文", exact: true });
    await expect(checkbox).not.toBeChecked();
    await expect(checkbox).toBeInViewport({ ratio: 1 });
    const before = await page.evaluate(() => scrollY);
    const box = await checkbox.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.down();
    try {
      await paint(page);
      expect(
        await page.evaluate(() => scrollY),
        "A held pointer must keep its click target in place",
      ).toBe(before);
      expect(await checkbox.boundingBox()).toEqual(box);
    } finally {
      await page.mouse.up();
    }
    await expect(checkbox).toBeChecked();
    expect(state.writes).toEqual([]);
    expect(state.errors).toEqual([]);
  });
}

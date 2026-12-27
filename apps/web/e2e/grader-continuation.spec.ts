import AxeBuilder from "./axe";
import { expect, test, type Page } from "@playwright/test";
import {
  platformResponse,
  TEST_CASE,
  TEST_CASE_DRAFT,
  VERSION,
  WORKSPACE_GRADER,
} from "../src/testing/fixtures/platform";

const draftText = "使用我新建的評分器檢查這份輸出";
const managementName = "管理評分器（另開分頁）";
const newVersion = "11111111-2222-4333-8444-555555555555";

async function open(page: Page, width: number, initial = false) {
  await page.setViewportSize({ width, height: width === 320 ? 568 : 900 });
  let graders = initial ? [structuredClone(WORKSPACE_GRADER)] : [];
  let current = structuredClone(TEST_CASE_DRAFT);
  let status = 200,
    reads = 0,
    mainReads = 0;
  let held: Promise<void> | undefined, release: (() => void) | undefined;
  const writes: { path: string; body: unknown }[] = [],
    errors: string[] = [],
    dialogs: string[] = [];
  page
    .context()
    .on("page", (child) => child.on("pageerror", (error) => errors.push(String(error))));
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("dialog", async (dialog) => {
    dialogs.push(dialog.message());
    await dialog.dismiss();
  });
  await page.context().route("**/*", async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname;
    if (["document", "stylesheet", "script", "font"].includes(request.resourceType()))
      return route.continue();
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) {
      const body = request.postDataJSON();
      writes.push({ path, body });
      if (request.method() === "POST" && path === "/evaluation/graders") {
        const grader = {
          ...WORKSPACE_GRADER,
          name: body.name,
          instructions: body.instructions,
          version: 1,
          version_id: newVersion,
        };
        graders = [...graders, grader];
        return route.fulfill({ status: 201, json: grader });
      }
      if (request.method() === "POST" && path === `/test-cases/${TEST_CASE}/criteria`) {
        current = {
          ...current,
          acceptance_criteria: [
            ...current.acceptance_criteria,
            { id: "grader-task-saved", ...body, confirmed_at: null },
          ],
        };
        return route.fulfill({ status: 201, json: current });
      }
      return route.fulfill({ status: 405, json: { error: "unexpected fixture write" } });
    }
    if (path === "/evaluation/graders") {
      reads++;
      if (request.frame().page() === page) mainReads++;
      if (held) await held;
      return status === 200
        ? route.fulfill({ json: { graders } })
        : route.fulfill({ status, json: { error: "評分器暫時無法讀取" } });
    }
    if (path === `/test-cases/${TEST_CASE}`) return route.fulfill({ json: current });
    const response = platformResponse(request.url());
    return route.fulfill({ status: response.status, json: response.body });
  });
  await page.goto(`/lab/test-cases/${TEST_CASE}?version=${VERSION}`);
  const text = page.getByRole("textbox", { name: "新增驗收條件", exact: true });
  await text.fill(draftText);
  await page.getByText("自訂判定方式（選用）", { exact: true }).click();
  await page.locator("#check-editor-root").selectOption("prompt_grader");
  await page.getByRole("button", { name: "開始設計", exact: true }).click();
  const picker = page.getByRole("combobox", { name: "評分器版本", exact: true });
  await expect(picker).toBeEnabled();
  const node = page.locator(".check-editor-node");
  const refresh = node.getByRole("button", { name: /更新評分器/ });
  return {
    text,
    picker,
    node,
    refresh,
    writes,
    errors,
    dialogs,
    readCount: () => reads,
    mainReads: () => mainReads,
    setStatus: (next: number) => {
      status = next;
    },
    revise: () => {
      graders = [{ ...WORKSPACE_GRADER, version: 2, version_id: newVersion }];
    },
    hold: () => {
      held = new Promise<void>((resolve) => {
        release = resolve;
      });
    },
    release: () => {
      held = undefined;
      release?.();
    },
  };
}

async function preserved(page: Page, state: Awaited<ReturnType<typeof open>>) {
  await expect(state.text).toHaveValue(draftText);
  expect(new URL(page.url()).pathname).toBe(`/lab/test-cases/${TEST_CASE}`);
  expect(new URL(page.url()).searchParams.get("version")).toBe(VERSION);
  expect(state.dialogs).toEqual([]);
  expect(state.errors).toEqual([]);
}

async function add(page: Page, state: Awaited<ReturnType<typeof open>>, version: string) {
  await page.getByRole("link", { name: "回到新增驗收條件", exact: true }).click();
  await page.getByRole("button", { name: "新增", exact: true }).click();
  await expect(page.locator("#criterion-grader-task-saved")).toHaveValue(draftText);
  expect(state.writes.at(-1)).toEqual({
    path: `/test-cases/${TEST_CASE}/criteria`,
    body: {
      source: "user",
      text: draftText,
      check: { kind: "prompt_grader", values: [version] },
    },
  });
}

for (const width of [320, 375, 1280]) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height: width === 320 ? 568 : 900 } });
    for (const entry of ["node", "intro"]) {
      test(`create a missing grader in another tab and continue the same criterion from ${entry} at ${width}px`, async ({
        page,
      }) => {
        const state = await open(page, width);
        const management =
          entry === "node"
            ? state.node.getByRole("link", { name: /管理評分器/ })
            : page
                .getByText("自訂判定方式（選用）", { exact: true })
                .locator("..")
                .locator(":scope > p")
                .getByRole("link", { name: /管理評分器/ });
        await expect(management).toHaveAttribute("target", "_blank");
        await expect(management).toHaveAccessibleName(managementName);
        await expect(management).toHaveAttribute("rel", /noopener/);
        await expect(state.picker).toHaveAccessibleDescription(
          "目前沒有可選的評分器版本；新增或改版後，回來更新清單。",
        );
        if (entry === "node") {
          await state.picker.focus();
          await page.keyboard.press("Tab");
          await expect(
            management,
            "Management must be keyboard reachable from the grader picker",
          ).toBeFocused();
        } else await management.focus();
        const opened = page.waitForEvent("popup");
        await page.keyboard.press("Enter");
        const popup = await opened;
        try {
          await expect(popup).toHaveURL(/\/lab\/graders$/);
          await popup
            .locator("summary")
            .filter({ hasText: /^新增評分器$/ })
            .click();
          await popup.locator("#grader-create-name").fill("新建立的輸出評分器");
          await popup
            .locator("#grader-create-instructions")
            .fill("根據這條驗收條件檢查輸出並引出證據。");
          await popup.locator("#grader-create-reason").fill("用於目前這份驗收設計");
          await popup.getByRole("button", { name: "新增評分器", exact: true }).click();
          await expect(
            popup.getByRole("heading", { name: "新建立的輸出評分器 v1", exact: true }),
          ).toBeVisible();
          await preserved(page, state);
          await expect(state.picker.locator("option")).toHaveCount(1);
          expect(state.mainReads()).toBe(1);
        } finally {
          await popup.close();
        }
        await page.bringToFront();
        await state.refresh.focus();
        await page.keyboard.press("Enter");
        await expect(state.picker.locator(`option[value="${newVersion}"]`)).toContainText(
          "新建立的輸出評分器 v1",
        );
        await expect(state.picker).toHaveValue("");
        await expect(page.getByRole("button", { name: "新增", exact: true })).toBeDisabled();
        expect(state.mainReads()).toBe(2);
        await preserved(page, state);
        await page.screenshot({
          path: test.info().outputPath("grader-created-draft-preserved.png"),
        });
        const axe = await new AxeBuilder({ page }).include(".check-editor-panel").analyze();
        expect(axe.violations).toEqual([]);
        await state.picker.selectOption(newVersion);
        await add(page, state, newVersion);
        expect(state.writes).toHaveLength(2);
      });
    }
  });

  test(`refreshing latest graders keeps the explicitly selected immutable version at ${width}px`, async ({
    page,
  }) => {
    const state = await open(page, width, true);
    await state.picker.selectOption(WORKSPACE_GRADER.version_id);
    state.revise();
    state.hold();
    try {
      await state.refresh.focus();
      await page.keyboard.press("Enter");
      await expect(state.refresh).toBeDisabled();
      await expect(state.refresh).toHaveText("更新評分器中…");
      await expect(state.picker).toHaveValue(WORKSPACE_GRADER.version_id);
      state.release();
      await expect(state.picker.locator(`option[value="${newVersion}"]`)).toContainText("v2");
      await expect(state.picker).toHaveValue(WORKSPACE_GRADER.version_id);
      await expect(state.node).toContainText("重新選取才會更換版本");
      await expect(
        state.refresh,
        "A completed refresh must retain the keyboard continuation point",
      ).toBeFocused();
      await preserved(page, state);
      expect(state.writes).toEqual([]);
      await add(page, state, WORKSPACE_GRADER.version_id);
      expect(state.writes).toHaveLength(1);
    } finally {
      state.release();
    }
  });

  test(`a grader refresh read failure preserves the draft and recovers locally at ${width}px`, async ({
    page,
  }) => {
    const state = await open(page, width, true);
    await state.picker.selectOption(WORKSPACE_GRADER.version_id);
    state.setStatus(503);
    await state.refresh.click();
    const failure = page.getByRole("alert").filter({ hasText: "暫時無法讀取評分器" });
    await expect(failure).toBeVisible();
    await expect(state.picker).toBeDisabled();
    await expect(state.picker).toHaveValue(WORKSPACE_GRADER.version_id);
    await preserved(page, state);
    await expect
      .poll(
        () =>
          page
            .locator(".check-editor")
            .evaluate((editor) => editor.contains(document.activeElement)),
        {
          message: "A failed manual refresh must keep keyboard focus in the check editor",
        },
      )
      .toBe(true);
    state.setStatus(200);
    await page.getByRole("button", { name: "再試一次", exact: true }).click();
    await expect(state.picker).toBeEnabled();
    await expect(state.picker).toHaveValue(WORKSPACE_GRADER.version_id);
    await preserved(page, state);
    expect(state.mainReads()).toBe(3);
    expect(state.writes).toEqual([]);
  });

  test(`an offline grader refresh explains its wait and resumes without losing selection at ${width}px`, async ({
    page,
  }) => {
    const state = await open(page, width, true);
    try {
      await state.picker.selectOption(WORKSPACE_GRADER.version_id);
      await page.context().setOffline(true);
      await state.refresh.click();
      await expect(state.refresh).toHaveText("等待連線更新評分器…");
      await expect(state.refresh).toBeDisabled();
      await expect(state.picker).toHaveValue(WORKSPACE_GRADER.version_id);
      expect(state.mainReads()).toBe(1);
      await page.context().setOffline(false);
      await expect(state.refresh).toHaveText("更新評分器清單");
      await expect(state.refresh).toBeEnabled();
      await expect(state.picker).toHaveValue(WORKSPACE_GRADER.version_id);
      await preserved(page, state);
      expect(state.mainReads()).toBe(2);
      expect(state.writes).toEqual([]);
    } finally {
      await page.context().setOffline(false);
    }
  });

  for (const outcome of ["successful", "failed"]) {
    test(`a ${outcome} grader refresh does not steal focus from a newer criterion edit at ${width}px`, async ({
      page,
    }) => {
      const state = await open(page, width, true);
      state.hold();
      state.setStatus(outcome === "failed" ? 503 : 200);
      try {
        await state.refresh.click();
        await expect(state.refresh).toBeDisabled();
        await state.text.fill("更新期間繼續編輯的驗收條件");
        state.release();
        if (outcome === "failed")
          await expect(
            page.getByRole("alert").filter({ hasText: "暫時無法讀取評分器" }),
          ).toBeVisible();
        else await expect(state.refresh).toBeEnabled();
        await expect(state.text).toBeFocused();
        await expect(state.text).toHaveValue("更新期間繼續編輯的驗收條件");
        expect(state.writes).toEqual([]);
        expect(state.errors).toEqual([]);
      } finally {
        state.release();
      }
    });
  }
}

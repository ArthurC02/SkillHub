import { expect, test, type Page } from "@playwright/test";
import { SKILL, VERSION, TEST_CASE, TEST_CASE_DRAFT } from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";
import AxeBuilder, { auditsAccessibility } from "./axe";

const NAME = "第一個驗證情境";
const PROMPT = "請整理這份文件。";
const PENDING = "正在建立測試題；完成後會開啟新題目，再補測試資料與驗收條件。";

async function creationPlatform(page: Page, mode: string) {
  await stubPlatform(page);
  const posts: unknown[] = [];
  const detailReads: string[] = [];
  let reads = 0;
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let entered!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const row = {
    ...TEST_CASE_DRAFT,
    name: NAME,
    user_prompt: PROMPT,
    acceptance_criteria: [],
    rubric: undefined,
    simulated_user_facts: [],
  };
  await page.route("**/test-cases**", async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname;
    if (path === "/test-cases") {
      if (request.method() === "POST") {
        posts.push(request.postDataJSON());
        entered();
        await held;
        if (mode === "retry" && posts.length < 3)
          return route.fulfill({ status: 503, json: { error: "service unavailable" } });
        if (mode === "network") return route.abort("failed");
        if (mode === "malformed")
          return route.fulfill({ status: 201, body: "{", contentType: "application/json" });
        return route.fulfill({
          status: mode === "server" ? 503 : 201,
          json:
            mode === "null"
              ? null
              : mode === "incomplete"
                ? {}
                : mode === "invalid-id"
                  ? { ...row, test_case_id: "not-an-id" }
                  : mode === "wrong-skill"
                    ? { ...row, skill_id: "abcdef01-2345-4789-abcd-0123456789ab" }
                    : mode === "server"
                      ? { error: "service unavailable" }
                      : row,
        });
      }
      reads += 1;
      if (mode === "server" && reads === 2)
        return route.fulfill({ status: 503, json: { error: "service unavailable" } });
      return route.fulfill({
        json: {
          test_cases:
            posts.length && (mode !== "retry" || posts.length >= 3)
              ? [
                  {
                    ...row,
                    skill_name: "PDF Summariser",
                    criteria_confirmed: 0,
                    criteria_total: 0,
                    has_rubric: false,
                  },
                ]
              : [],
        },
      });
    }
    if (path === `/test-cases/${TEST_CASE}`) {
      detailReads.push(path);
      return route.fulfill({ json: row });
    }
    return route.fallback();
  });
  return { posts, detailReads, release, started };
}

async function openCreation(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`/skills/${SKILL}/versions/${VERSION}`);
  await page.getByRole("link", { name: "驗證 v2", exact: true }).click();
  if (width <= 1024) await page.getByRole("link", { name: "建立測試題", exact: true }).click();
  await page.getByLabel("名稱", { exact: true }).fill(NAME);
  await page.getByLabel("任務提示（User Prompt）", { exact: true }).fill(PROMPT);
  await expect(page.getByRole("button", { name: "建立", exact: true })).toBeEnabled();
}

async function inspectLayout(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (auditsAccessibility(test.info())) {
    const report = await new AxeBuilder({ page }).include("main").analyze();
    expect(report.passes.length).toBeGreaterThan(0);
    expect(report.testEngine.version).not.toBe("not run");
    expect(report.violations).toEqual([]);
    expect(report.incomplete).toEqual([]);
  }
}

async function verifyIndexHeading(page: Page) {
  const heading = page.locator("#existing-test-cases-heading");
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
  const position = await heading.evaluate((element) => ({
    top: element.getBoundingClientRect().top,
    header: document.querySelector(".app-header")!.getBoundingClientRect().bottom,
  }));
  expect(position.top).toBeGreaterThanOrEqual(position.header);
  return heading;
}

for (const width of [375, 1280]) {
  test(`each explicit test case retry hands back its result before successful continuation at ${width}px`, async ({
    page,
  }) => {
    const platform = await creationPlatform(page, "retry");
    try {
      await openCreation(page, width);
      const create = page.getByRole("button", { name: "建立", exact: true });
      for (const attempt of [1, 2]) {
        await expect(create).toBeEnabled();
        await create.focus();
        await page.keyboard.press("Enter");
        await expect.poll(() => platform.posts.length).toBe(attempt);
        if (attempt === 1) platform.release();
        await expect(
          page.getByRole("alert").filter({ hasText: "尚未確認測試題是否已建立" }),
        ).toBeFocused();
        await expect(
          page.getByRole("status").filter({ hasText: "這個小工具還沒有測試題。" }),
        ).toBeVisible();
        await expect(page.getByLabel("名稱", { exact: true })).toHaveValue(NAME);
      }
      await expect(create).toBeEnabled();
      await create.focus();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(`/lab/test-cases/${TEST_CASE}?version=${VERSION}`);
      await expect(page.getByRole("heading", { level: 1, name: NAME, exact: true })).toBeVisible();
      expect(platform.posts).toHaveLength(3);
    } finally {
      platform.release();
    }
  });

  test(`creating a test case protects the submitted draft and opens its exact version at ${width}px`, async ({
    page,
  }) => {
    const platform = await creationPlatform(page, "valid");
    try {
      await openCreation(page, width);
      await page.getByRole("button", { name: "建立", exact: true }).click();
      await platform.started;
      for (const label of ["小工具", "名稱", "任務提示（User Prompt）"]) {
        await expect(page.getByLabel(label, { exact: true })).toBeDisabled();
        await expect(page.getByLabel(label, { exact: true })).toHaveAccessibleDescription(PENDING);
      }
      await expect(page.getByRole("status").filter({ hasText: PENDING })).toBeInViewport();
      await page
        .locator(".test-case-editor form")
        .evaluate((form) =>
          form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
        );
      await inspectLayout(page);
      await page.screenshot({ path: test.info().outputPath("test-case-creating.png") });
      platform.release();
      await expect(page).toHaveURL(`/lab/test-cases/${TEST_CASE}?version=${VERSION}`);
      await expect(page.getByRole("heading", { level: 1, name: NAME, exact: true })).toBeVisible();
      expect(platform.posts).toEqual([{ skill_id: SKILL, name: NAME, user_prompt: PROMPT }]);
    } finally {
      platform.release();
    }
  });

  for (const mode of [
    "incomplete",
    "null",
    "invalid-id",
    "wrong-skill",
    "network",
    "server",
    "malformed",
  ]) {
    test(`${mode} test case receipt preserves the draft and reaches its readable record without replay at ${width}px`, async ({
      page,
    }) => {
      const platform = await creationPlatform(page, mode);
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(String(error)));
      try {
        await openCreation(page, width);
        await page.getByRole("button", { name: "建立", exact: true }).click();
        await platform.started;
        platform.release();
        const alert = page.getByRole("alert").filter({ hasText: "尚未確認測試題是否已建立" });
        await expect(alert).toBeFocused();
        await expect(alert).toBeInViewport();
        await expect(page.getByLabel("名稱", { exact: true })).toHaveValue(NAME);
        await expect(page.getByLabel("任務提示（User Prompt）", { exact: true })).toHaveValue(
          PROMPT,
        );
        await expect(page.getByRole("button", { name: "建立", exact: true })).toBeEnabled();
        expect(platform.detailReads).toEqual([]);
        expect(platform.posts).toHaveLength(1);
        expect(errors).toEqual([]);
        await inspectLayout(page);
        await page.screenshot({ path: test.info().outputPath("test-case-unconfirmed.png") });
        await page.keyboard.press("Tab");
        await expect(
          page.getByRole("link", { name: "先核對測試題清單", exact: true }),
        ).toBeFocused();
        await page.keyboard.press("Enter");
        const heading = await verifyIndexHeading(page);
        const index = page.getByRole("region", { name: "既有的測試題", exact: true });
        if (mode === "server") {
          await expect(index.getByRole("alert")).toContainText("暫時無法讀取測試題");
          await page.keyboard.press("Tab");
          await expect(index.getByRole("button", { name: "再試一次", exact: true })).toBeFocused();
          await page.keyboard.press("Enter");
        }
        await expect(index.getByRole("link", { name: NAME, exact: true })).toBeVisible();
        await expect(heading).toBeFocused();
        await page.screenshot({ path: test.info().outputPath("test-case-records-check.png") });
        await page.keyboard.press("Tab");
        await expect(index.getByRole("button", { name: "重新整理", exact: true })).toBeFocused();
        await page.keyboard.press("Tab");
        await expect(index.getByRole("link", { name: "顯示全部", exact: true })).toBeFocused();
        await page.keyboard.press("Tab");
        await expect(index.getByRole("link", { name: NAME, exact: true })).toBeFocused();
        await page.keyboard.press("Enter");
        await expect(page).toHaveURL(`/lab/test-cases/${TEST_CASE}?version=${VERSION}`);
        await expect(
          page.getByRole("heading", { level: 1, name: NAME, exact: true }),
        ).toBeVisible();
        expect(platform.posts).toHaveLength(1);
        expect(errors).toEqual([]);
      } finally {
        platform.release();
      }
    });
  }
}

import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import {
  SKILL,
  SKILL_VERSIONS,
  skillDetail,
  platformResponse,
} from "../src/testing/fixtures/platform";
import { STATIC_KINDS, serveStatic } from "./stub";

const COPY = {
  skill_id: "abcdef01-2345-4789-abcd-0123456789ab",
  version_id: "abcdef02-2345-4789-abcd-0123456789ab",
  version_number: 1,
  name: "PDF Summariser-fork",
  summary: "",
  redistribution: "self_supplied",
};
type Outcome = "existing" | "success" | "conflict" | "unknown";

async function prepare(page: Page, context: BrowserContext, width: number, outcome: Outcome) {
  await page.setViewportSize({ width, height: 900 });
  const writes: string[] = [],
    errors: string[] = [];
  const version = { ...SKILL_VERSIONS.versions[0], version_id: COPY.version_id, version_number: 1 };
  let libraryFailed = false;
  context.on("page", (opened) => opened.on("pageerror", (error) => errors.push(String(error))));
  page.on("pageerror", (error) => errors.push(String(error)));
  await context.route("**/*", async (route, request) => {
    if (STATIC_KINDS.has(request.resourceType())) return serveStatic(route);
    const url = new URL(request.url()),
      path = url.pathname;
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) {
      writes.push(path);
      if (path !== `/skills/${SKILL}/fork` || request.method() !== "POST")
        return route.fulfill({ status: 405, json: { error: "unexpected fixture write" } });
      if (outcome === "success") return route.fulfill({ status: 201, json: COPY });
      return route.fulfill({
        status: outcome === "conflict" ? 409 : 503,
        json: {
          error:
            outcome === "conflict"
              ? "a skill with this name already exists in your workspace"
              : "service unavailable",
        },
      });
    }
    if (path === `/skills/${SKILL}/versions`) return route.fulfill({ json: { versions: [] } });
    if (path === `/skills/${COPY.skill_id}/versions`)
      return route.fulfill({ json: { versions: [version] } });
    if (path === `/api/skills/${COPY.skill_id}`)
      return route.fulfill({ json: { ...skillDetail(COPY.skill_id, COPY.name), version } });
    if (path === "/skills") {
      if (libraryFailed)
        return route.fulfill({ status: 503, json: { error: "service unavailable" } });
      const base = platformResponse(request.url()).body as { skills: Record<string, unknown>[] };
      const present =
        outcome === "existing" ||
        (outcome === "success" && writes.length > 0) ||
        outcome === "conflict";
      const copies = Array.from(
        { length: outcome === "conflict" ? 10 : present ? 1 : 0 },
        (_, index) => ({
          ...base.skills[0],
          ...COPY,
          forked_from_skill_id: SKILL,
          skill_id:
            index === 0
              ? COPY.skill_id
              : `abcdef01-2345-4789-abcd-${String(index + 1).padStart(12, "0")}`,
          name: index === 0 ? COPY.name : `${COPY.name}-${index + 1}`,
        }),
      );
      return route.fulfill({
        json: {
          skills: copies,
          limit: Number(url.searchParams.get("limit") ?? 100),
          total: copies.length,
          truncated: false,
        },
      });
    }
    const response = platformResponse(request.url());
    return route.fulfill({ status: response.status, json: response.body });
  });
  return {
    writes,
    errors,
    failLibrary: (failed: boolean) => {
      libraryFailed = failed;
    },
  };
}

async function visibleFocus(link: Locator) {
  await expect(link).toBeFocused();
  await expect(link).toBeInViewport({ ratio: 1 });
  const edges = await link.evaluate((element) => ({
    top: element.getBoundingClientRect().top,
    header: document.querySelector(".app-header")!.getBoundingClientRect().bottom,
  }));
  expect(edges.top).toBeGreaterThanOrEqual(edges.header);
}

async function tabTo(page: Page, link: Locator, reverse = false) {
  for (let step = 0; step < 90; step += 1) {
    await page.keyboard.press(reverse ? "Shift+Tab" : "Tab");
    if (await link.evaluate((element) => element === document.activeElement)) break;
  }
  await visibleFocus(link);
}

async function check(page: Page, observed: Awaited<ReturnType<typeof prepare>>, writes: number) {
  expect(observed.writes).toEqual(Array(writes).fill(`/skills/${SKILL}/fork`));
  expect(observed.errors).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

async function openSource(page: Page) {
  await page.goto(`/skills/${SKILL}`);
  const submit = page.getByRole("button", { name: "以這個小工具為起點建立我自己的", exact: true });
  await expect(submit).toBeEnabled();
  return submit;
}

async function inspectDestination(page: Page, destination: "version" | "package") {
  if (destination === "version") {
    await expect(page).toHaveURL(`/skills/${COPY.skill_id}/versions/${COPY.version_id}`);
    await expect(
      page.getByRole("heading", { level: 1, name: `${COPY.name} v1`, exact: true }),
    ).toBeVisible();
  } else {
    await expect(page).toHaveURL(`/skills/${COPY.skill_id}/package?version=${COPY.version_id}`);
    await expect(page.getByRole("button", { name: "建立下載套件", exact: true })).toBeEnabled();
    await expect(page.getByText("正在打包 v1", { exact: false })).toBeVisible();
  }
}

for (const width of [375, 1280]) {
  for (const intent of ["reuse", "trial", "package"] as const) {
    test(`the existing copy in ${intent} guidance can be opened and used by keyboard at ${width}px`, async ({
      page,
      context,
    }) => {
      const observed = await prepare(page, context, width, "existing");
      await openSource(page);
      const main = page.getByRole("main");
      const paragraph = main.locator("p").filter({
        hasText:
          intent === "reuse"
            ? "你的工作區已經有這個小工具的複本："
            : intent === "trial"
              ? "到它的頁面寫測試題並試跑。"
              : "到它的頁面打包並下載。",
      });
      const link = paragraph.getByRole("link", { name: COPY.name, exact: true });
      await expect(link).toBeVisible();
      await main.focus();
      await tabTo(page, link);
      await page.keyboard.press("Tab");
      await tabTo(page, link, true);
      await page.screenshot({ path: test.info().outputPath("existing-copy-keyboard.png") });
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(`/skills/${COPY.skill_id}`);
      await expect(
        page.getByRole("heading", { level: 1, name: COPY.name, exact: true }),
      ).toBeVisible();
      if (intent === "trial") {
        const trial = main.getByRole("link", { name: "此小工具的測試題", exact: true });
        await main.focus();
        await tabTo(page, trial);
        await page.keyboard.press("Enter");
        await expect(page).toHaveURL(
          `/lab/test-cases?skill=${COPY.skill_id}&version=${COPY.version_id}`,
        );
        await expect(
          page.getByRole("heading", { level: 1, name: "測試題", exact: true }),
        ).toBeVisible();
      } else if (intent === "package") {
        const packaging = main.getByRole("link", { name: "打包並下載這個版本", exact: true });
        await main.focus();
        await tabTo(page, packaging);
        await page.keyboard.press("Enter");
        await inspectDestination(page, "package");
      }
      await check(page, observed, 0);
    });
  }

  for (const destination of ["version", "package"] as const) {
    test(`a successful copy can continue to its exact ${destination} by keyboard at ${width}px`, async ({
      page,
      context,
    }) => {
      const observed = await prepare(page, context, width, "success");
      const submit = await openSource(page);
      await submit.focus();
      await page.keyboard.press("Enter");
      const version = page.getByRole("link", {
        name: `開啟 ${COPY.name} v1 並繼續驗證`,
        exact: true,
      });
      const packaging = page.getByRole("link", { name: "直接打包並下載 v1", exact: true });
      await visibleFocus(version);
      await expect(
        page.getByRole("button", { name: "已建立自己的版本", exact: true }),
      ).toBeDisabled();
      await page.getByRole("main").focus();
      await tabTo(page, version);
      await tabTo(page, packaging);
      if (destination === "version") await tabTo(page, version, true);
      await page.screenshot({ path: test.info().outputPath("copy-result-keyboard.png") });
      await page.keyboard.press("Enter");
      await inspectDestination(page, destination);
      await page.goBack();
      await expect(page).toHaveURL(`/skills/${SKILL}`);
      await expect(page.getByRole("link", { name: COPY.name, exact: true })).toHaveCount(3);
      await check(page, observed, 1);
    });
  }

  test(`a copy name conflict can open the Library by keyboard without resending at ${width}px`, async ({
    page,
    context,
  }) => {
    const observed = await prepare(page, context, width, "conflict");
    const submit = await openSource(page);
    await submit.focus();
    await page.keyboard.press("Enter");
    const failure = page.getByRole("alert", { name: "複製小工具結果", exact: true });
    await expect(failure).toContainText("副本已經有 10 份");
    await expect(failure).toBeFocused();
    const organize = page.getByRole("link", { name: "前往資產庫整理副本", exact: true });
    await tabTo(page, organize);
    await page.keyboard.press("Tab");
    await tabTo(page, organize, true);
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL("/library");
    await expect(
      page.getByRole("heading", { level: 1, name: "資產庫", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: COPY.name, exact: true })).toBeVisible();
    await check(page, observed, 1);
  });

  test(`an uncertain copy can verify the Library in a new tab by keyboard without resending at ${width}px`, async ({
    page,
    context,
  }) => {
    const observed = await prepare(page, context, width, "unknown");
    const submit = await openSource(page);
    await submit.focus();
    await page.keyboard.press("Enter");
    const failure = page.getByRole("alert", { name: "複製小工具結果", exact: true });
    await expect(failure).toContainText("尚未確認是否已複製");
    await expect(failure).toBeFocused();
    const verify = page.getByRole("link", { name: "另開資產庫確認複製結果", exact: true });
    await tabTo(page, verify);
    await page.keyboard.press("Tab");
    await tabTo(page, verify, true);
    observed.failLibrary(true);
    const opened = context.waitForEvent("page");
    await page.keyboard.press("Enter");
    const popup = await opened;
    try {
      await expect(
        popup.getByRole("alert").filter({ hasText: "暫時無法讀取資產庫內容" }),
      ).toBeVisible();
      await expect(popup.getByRole("main")).not.toContainText("資產庫還沒有任何小工具");
      observed.failLibrary(false);
      await popup.getByRole("button", { name: "再試一次", exact: true }).click();
      await expect(popup.getByRole("main")).toContainText("資產庫還沒有任何小工具");
      await check(popup, observed, 1);
    } finally {
      await popup.close();
    }
    await expect(failure).toContainText("尚未確認");
    await expect(page.getByRole("button", { name: "重新送出複製請求", exact: true })).toBeEnabled();
    await check(page, observed, 1);
  });
}

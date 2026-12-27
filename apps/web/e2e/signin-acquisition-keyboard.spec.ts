import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import {
  OWN_BUNDLE,
  PUBLIC_BUNDLE_PUBLICATION,
  PUBLISHER,
  TEST_CASE,
  VERSION,
  platformResponse,
} from "../src/testing/fixtures/platform";
import { STATIC_KINDS, serveStatic } from "./stub";

async function tabTo(page: Page, target: Locator) {
  for (let step = 0; step < 120; step++) {
    if (await target.evaluate((element) => element === document.activeElement)) break;
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
  await expect(target).toBeInViewport({ ratio: 1 });
  await expect
    .poll(() =>
      target.evaluate(
        (element) =>
          element.getBoundingClientRect().top -
          (element.closest(".app-header")
            ? 0
            : document.querySelector(".app-header")!.getBoundingClientRect().bottom),
      ),
    )
    .toBeGreaterThanOrEqual(0);
}

async function fixture(context: BrowserContext, guest = false) {
  const writes: string[] = [];
  const auth: string[] = [];
  const errors: string[] = [];
  context.on("page", (page) => page.on("pageerror", (error) => errors.push(String(error))));
  await context.route("**/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === "/auth/github/login") {
      auth.push(url.searchParams.get("return_to")!);
      return route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: '<meta charset="utf-8"><h1>登入接續已交接</h1>',
      });
    }
    if (STATIC_KINDS.has(request.resourceType())) return serveStatic(route);
    if (url.pathname === "/api/skills/search/reasons") {
      const data = platformResponse(request.url());
      return route.fulfill({ status: data.status, json: data.body });
    }
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) {
      writes.push(`${request.method()} ${url.pathname}${url.search}`);
      return url.pathname.endsWith("/acquisitions") || url.pathname.endsWith("/export")
        ? route.abort("failed")
        : route.fulfill({ status: 405, json: { error: "unexpected fixture write" } });
    }
    if (guest && (url.pathname === "/me" || url.pathname.startsWith("/test-cases/")))
      return route.fulfill({ status: 401, json: { error: "not authenticated" } });
    if (url.pathname === "/me/bundles") return route.fulfill({ json: { bundles: [OWN_BUNDLE] } });
    if (url.pathname === "/me/bundles/overview")
      return route.fulfill({
        json: { bundles: [{ bundle: OWN_BUNDLE.bundle, latest_version: OWN_BUNDLE }] },
      });
    if (url.pathname === `/publications/${PUBLISHER}/${OWN_BUNDLE.bundle}`)
      return route.fulfill({ json: PUBLIC_BUNDLE_PUBLICATION });
    const data = platformResponse(request.url());
    return route.fulfill({ status: data.status, json: data.body });
  });
  return { writes, auth, errors };
}

for (const width of [375, 1280]) {
  for (const location of ["header", "protected task"] as const) {
    test(`a guest reaches ${location} sign-in by keyboard and retains task context at ${width}px`, async ({
      page,
      context,
    }) => {
      const state = await fixture(context, true);
      page.on("pageerror", (error) => state.errors.push(String(error)));
      await page.setViewportSize({ width, height: 900 });
      const source =
        location === "header"
          ? "/?q=pdf#signin-return"
          : `/lab/test-cases/${TEST_CASE}?version=${VERSION}#task-results`;
      await page.goto(source);
      const area = location === "header" ? page.getByRole("banner") : page.getByRole("main");
      const signIn = area.getByRole("link", { name: "使用 GitHub 登入", exact: true });
      await expect(signIn).toBeVisible();
      await (location === "header" ? page.locator(".skip-link") : page.getByRole("main")).focus();
      await tabTo(page, signIn);
      await expect(signIn).toHaveAttribute("tabindex", "0");
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      await expect(signIn).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(
        page.getByRole("heading", { name: "登入接續已交接", exact: true }),
      ).toBeVisible();
      expect(new URL(page.url()).pathname).toBe("/auth/github/login");
      expect(state.auth).toEqual([source]);
      expect(state.writes).toEqual([]);
      await page.goBack();
      await expect(page).toHaveURL(`http://127.0.0.1:4173${source}`);
      await expect(signIn).toBeVisible();
      expect(state.errors).toEqual([]);
    });
  }

  for (const location of ["public Bundle", "private Bundle"] as const) {
    test(`an uncertain ${location} opens verification by keyboard without repeating the request at ${width}px`, async ({
      page,
      context,
    }) => {
      const state = await fixture(context);
      page.on("pageerror", (error) => state.errors.push(String(error)));
      await page.setViewportSize({ width, height: 900 });
      const privateBundle = location === "private Bundle";
      const source = privateBundle
        ? "/workspace/downloads"
        : `/p/${PUBLISHER}/${OWN_BUNDLE.bundle}`;
      await page.goto(source);
      const control = page.getByRole("button", {
        name: privateBundle ? "匯出 v1.1.0 Plugin" : "下載",
        exact: true,
      });
      await expect(control).toBeEnabled();
      await page.getByRole("main").focus();
      await tabTo(page, control);
      await page.keyboard.press("Enter");
      const alert = page.getByRole("alert").filter({ hasText: "下載結果尚未確認" });
      await expect(alert).toBeFocused();
      const recovery = page.getByRole("link", { name: "另開交付紀錄核對", exact: true });
      await tabTo(page, recovery);
      await expect(recovery).toHaveAttribute("tabindex", "0");
      await expect(recovery).toHaveAttribute("href", "/workspace/downloads");
      await expect(recovery).toHaveAttribute("target", "_blank");
      await expect(recovery).toHaveAttribute("rel", "noopener noreferrer");
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      await expect(recovery).toBeFocused();
      const opened = context.waitForEvent("page");
      await page.keyboard.press("Enter");
      const verification = await opened;
      try {
        await expect(verification).toHaveURL("http://127.0.0.1:4173/workspace/downloads");
        await expect(
          verification.getByRole("heading", { name: "交付紀錄", exact: true }),
        ).toBeVisible();
        expect(await verification.evaluate(() => window.opener === null)).toBe(true);
      } finally {
        await verification.close();
      }
      await page.bringToFront();
      await expect(page).toHaveURL(`http://127.0.0.1:4173${source}`);
      await expect(alert).toContainText("下載結果尚未確認");
      expect(state.writes).toEqual([
        privateBundle
          ? `POST /me/bundles/${OWN_BUNDLE.bundle}/export?version=1.1.0`
          : `POST /publications/${PUBLISHER}/${OWN_BUNDLE.bundle}/acquisitions`,
      ]);
      expect(state.auth).toEqual([]);
      expect(state.errors).toEqual([]);
      await page.screenshot({ path: test.info().outputPath("uncertain-delivery-keyboard.png") });
    });
  }
}

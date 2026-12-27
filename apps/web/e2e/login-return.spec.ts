import { expect, test } from "@playwright/test";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { SEARCH, SKILL, platformResponse } from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

for (const width of [375, 1280]) {
  for (const outcome of ["success", "cancelled"] as const) {
    test(`login ${outcome} resumes the selected task at ${width}px`, async ({ page, baseURL }) => {
      await stubPlatform(page);
      await page.setViewportSize({ width, height: 900 });
      let signedIn = false;
      const loginTargets: string[] = [];
      const submittedRequests: string[] = [];
      const searchQueries: unknown[] = [];
      const reasonQueries: unknown[] = [];
      await page.route(/\/api\/skills\/search(\?|$)/, (route) => {
        const query = new URL(route.request().url()).searchParams.get("q") ?? "";
        searchQueries.push(query);
        return route.fulfill({ json: { ...SEARCH, query, reason_query: query } });
      });
      await page.route("**/me", async (route) => {
        if (!signedIn) return route.fulfill({ status: 401, json: { error: "no session" } });
        const { body, status } = platformResponse(route.request().url());
        return route.fulfill({ status, json: body });
      });
      const receiver = createServer((request, response) => {
        const target = new URL(request.url!, "http://localhost").searchParams.get("return_to")!;
        loginTargets.push(target);
        signedIn = outcome === "success";
        const destination = new URL(target, baseURL);
        if (!signedIn) destination.searchParams.set("login_error", "cancelled");
        response.writeHead(302, { location: destination.href }).end();
      });
      await new Promise<void>((resolve, reject) => {
        receiver.once("error", reject);
        receiver.listen(0, "127.0.0.1", resolve);
      });
      try {
        await page.route("**/auth/github/login?*", (route) =>
          route.continue({
            url: `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/login${new URL(route.request().url()).search}`,
          }),
        );
        page.on("request", (request) => {
          if (request.method() !== "GET") {
            const path = new URL(request.url()).pathname;
            submittedRequests.push(`${request.method()} ${path}`);
            if (path === "/api/skills/search/reasons")
              reasonQueries.push(request.postDataJSON().query);
          }
        });
        const task =
          outcome === "success" ? `/skills/${SKILL}#skill-copy-heading` : "/?q=task#main-content";
        await page.goto(task);
        await expect(
          page.getByRole("link", { name: "使用 GitHub 登入", exact: true }).first(),
        ).toBeVisible();
        const original = new URL(page.url());
        const heading = await page.locator("main h1").textContent();
        if (outcome === "cancelled") await expect.poll(() => reasonQueries).toEqual(["task"]);
        await page.getByRole("link", { name: "使用 GitHub 登入", exact: true }).first().click();
        await expect(page.locator("main h1")).toHaveText(heading!);
        if (signedIn) {
          await expect(page.getByRole("button", { name: "登出", exact: true })).toBeVisible();
        } else {
          await expect(
            page.getByRole("alert").filter({ hasText: "你在 GitHub 取消了授權，所以沒有登入。" }),
          ).toBeVisible();
          await expect(page.getByRole("textbox", { name: "任務描述", exact: true })).toHaveValue(
            "task",
          );
        }
        await expect.poll(() => new URL(page.url()).search).toBe(original.search);
        expect(new URL(page.url()).pathname).toBe(original.pathname);
        expect(new URL(page.url()).hash).toBe(original.hash);
        expect(loginTargets).toEqual([original.pathname + original.search + original.hash]);
        if (outcome === "cancelled")
          await expect.poll(() => reasonQueries).toEqual(["task", "task"]);
        expect(submittedRequests).toEqual(
          outcome === "cancelled"
            ? ["POST /api/skills/search/reasons", "POST /api/skills/search/reasons"]
            : [],
        );
        expect(searchQueries).toEqual(outcome === "cancelled" ? ["task", "task"] : []);
        expect(
          await page
            .locator("body")
            .evaluate(
              () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
            ),
        ).toBe(true);
      } finally {
        receiver.closeAllConnections();
        await new Promise<void>((resolve) => receiver.close(() => resolve()));
      }
    });
  }
}

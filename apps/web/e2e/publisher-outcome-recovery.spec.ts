import AxeBuilder from "./axe";
import { expect, test, type Page } from "@playwright/test";
import { OWN_PUBLISHER, SKILL, VERSION } from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

type Mode = "confirmed" | "invalid" | "missing" | "paused";

async function stubRegistration(page: Page, mode: Mode) {
  await stubPlatform(page);
  const registered = { ...OWN_PUBLISHER, name: "kept-namespace" };
  const writes: { method: string; path: string; body: unknown }[] = [];
  let reads = 0;
  page.on("request", (request) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method()))
      writes.push({
        method: request.method(),
        path: new URL(request.url()).pathname,
        body: request.postDataJSON(),
      });
  });
  await page.route("**/me/publications", (route) => route.fulfill({ json: { publications: [] } }));
  await page.route(`**/skills/${SKILL}/publication`, (route) =>
    route.fulfill({ status: 404, json: { error: "not published" } }),
  );
  await page.route("**/me/publisher", async (route) => {
    if (route.request().method() === "POST") {
      if (mode === "paused") {
        await page.evaluate(() => window.dispatchEvent(new Event("offline")));
        return route.fulfill({ status: 503, json: { error: "unavailable" } });
      }
      return route.fulfill({ status: 201, json: mode === "invalid" ? null : registered });
    }
    reads++;
    if (
      reads === 1 ||
      mode === "paused" ||
      (mode === "missing" && reads === 2) ||
      (mode === "invalid" && reads > 2)
    )
      return route.fulfill({ status: 404, json: { error: "no publisher" } });
    if (reads === 2) return route.fulfill({ status: 503, json: { error: "unavailable" } });
    return route.fulfill({ json: registered });
  });
  return { writes, reads: () => reads };
}

for (const owner of [
  { name: "workspace", url: "/workspace/downloads", region: "發佈者名稱" },
  { name: "version", url: `/skills/${SKILL}/versions/${VERSION}`, region: "發佈" },
]) {
  for (const mode of ["confirmed", "invalid", "missing", "paused"] as const) {
    test(`publisher ${owner.name} keeps its ${mode} registration outcome at 375px`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width: 375, height: 900 });
      const fixture = await stubRegistration(page, mode);
      await page.goto(owner.url);
      const section = page.getByRole("region", { name: owner.region, exact: true });
      const input = section.getByRole("textbox", { name: "發佈者名稱", exact: true });
      await input.fill("kept-namespace");
      await page.evaluate(() =>
        window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }),
      );
      await expect(input).toBeFocused();
      await page.keyboard.press("Enter");
      try {
        const confirmed = mode === "confirmed" || mode === "missing";
        const result = confirmed
          ? section.getByRole("status").filter({ hasText: "已註冊「kept-namespace」" })
          : section
              .getByRole("alert")
              .filter({ hasText: "註冊「kept-namespace」：尚未確認註冊是否已完成" });
        await expect(result).toBeVisible();
        await expect(section.locator("form.publisher-form")).toHaveCount(0);
        await expect(section).not.toContainText("上面的狀態已重新讀取");
        await expect
          .poll(() =>
            result.evaluate((element) => {
              const bounds = element.getBoundingClientRect();
              return (
                bounds.top >=
                  document.querySelector(".app-header")!.getBoundingClientRect().bottom &&
                bounds.bottom <= innerHeight
              );
            }),
          )
          .toBe(true);
        expect(fixture.writes).toEqual([
          { method: "POST", path: "/me/publisher", body: { name: "kept-namespace" } },
        ]);
        if (mode === "paused") {
          await expect(section).toContainText("等待連線");
          await expect(section).toContainText("正在核對發佈者名稱");
          expect(fixture.reads()).toBe(1);
        } else {
          expect(fixture.reads()).toBe(2);
          if (mode !== "missing")
            await expect(
              section.getByRole("alert").filter({ hasText: "暫時無法讀取發佈者" }),
            ).toBeVisible();
        }
        await page.screenshot({ path: info.outputPath("publisher-outcome-phone.png") });
        if (mode === "paused") await page.evaluate(() => window.dispatchEvent(new Event("online")));
        else
          await section
            .getByRole("button", {
              name: mode === "missing" ? "重新確認發佈者名稱" : "再試一次",
              exact: true,
            })
            .click();
        if (mode === "invalid" || mode === "paused") {
          await expect(input).toHaveValue("kept-namespace");
          await expect(input).toBeEnabled();
          await expect(result).toBeVisible();
        } else {
          await expect(result).toHaveCount(0);
          await expect(section.locator("form.publisher-form")).toHaveCount(0);
          await expect(section).toContainText(
            owner.name === "workspace" ? "kept-namespace" : "發佈名稱",
          );
        }
        expect(fixture.reads()).toBe(mode === "paused" ? 2 : 3);
        expect(fixture.writes).toHaveLength(1);
        const report = await new AxeBuilder({ page }).include("main").analyze();
        expect(report.violations).toEqual([]);
        expect(report.incomplete).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        await page.screenshot({ path: info.outputPath("publisher-recovered-phone.png") });
      } finally {
        await page.evaluate(() => window.dispatchEvent(new Event("online")));
      }
    });
  }
}

import { expect, test } from "@playwright/test";
import { RUN, platformResponse } from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

for (const viewport of [
  { name: "small-phone", width: 320 },
  { name: "phone", width: 375 },
  { name: "tablet-small", width: 640 },
  { name: "tablet-boundary", width: 641 },
  { name: "tablet", width: 768 },
  { name: "desktop", width: 1280 },
]) {
  test(`the Tip keeps valid paragraph structure at ${viewport.name} width`, async ({
    page,
  }, testInfo) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await stubPlatform(page);
    await page.route(`**/runs/${RUN}/trace`, (route) => {
      const { body, status } = platformResponse(route.request().url());
      return route.fulfill({ status, json: { ...(body as object), status: "running" } });
    });
    await page.setViewportSize({ width: viewport.width, height: 900 });
    await page.goto(`/runs/${RUN}`);

    const trigger = page.locator("button.tip-trigger");
    const content = page.locator("p.tip-content");
    const explanation = page.locator(".in-flight-explanation");
    const readGeometry = () =>
      page.evaluate(() => {
        const rectFor = (selector: string) => {
          const rect = document.querySelector(selector)?.getBoundingClientRect();
          return rect && { left: rect.left, right: rect.right, width: rect.width };
        };
        const selectorFor = (element: Element) => {
          const classes = Array.from(element.classList).join(".");
          return `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""}${classes ? `.${classes}` : ""}`;
        };
        return {
          viewport: { width: window.innerWidth, height: window.innerHeight },
          scrollWidth: document.documentElement.scrollWidth,
          tip: rectFor("[data-tip]"),
          trigger: rectFor("button.tip-trigger"),
          content: rectFor("p.tip-content"),
          overflowSelectors: Array.from(document.querySelectorAll("body, body *"))
            .filter((element) => {
              const rect = element.getBoundingClientRect();
              return (
                element.getClientRects().length > 0 &&
                (rect.left < -1 || rect.right > window.innerWidth + 1)
              );
            })
            .map(selectorFor),
        };
      });
    const assertNoHorizontalOverflow = async (stage: string, checkTipContent: boolean) => {
      const geometry = await readGeometry();
      const diagnostic = `${stage}: ${JSON.stringify(geometry)}`;
      expect(geometry.scrollWidth, diagnostic).toBeLessThanOrEqual(geometry.viewport.width + 1);
      if (checkTipContent) {
        expect(geometry.content, diagnostic).toBeDefined();
        if (!geometry.content) return;
        expect(geometry.content.left, diagnostic).toBeGreaterThanOrEqual(0);
        expect(geometry.content.right, diagnostic).toBeLessThanOrEqual(geometry.viewport.width);
      }
    };
    await expect(trigger).toHaveCount(1);
    await expect(content).toBeHidden();
    await expect(page.locator("p p")).toHaveCount(0);
    expect(
      await content.evaluate((element) => element.parentElement?.closest("p, span") === null),
    ).toBe(true);
    expect(
      await explanation.evaluate((element) => {
        const style = getComputedStyle(element);
        return element.getBoundingClientRect().width <= 40 * Number.parseFloat(style.fontSize);
      }),
    ).toBe(true);
    await assertNoHorizontalOverflow("before opening Tip", false);

    await trigger.click();
    await expect(content).toBeVisible();
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    await assertNoHorizontalOverflow("after opening Tip", true);
    if (viewport.name === "phone" || viewport.name === "desktop") {
      const screenshot = testInfo.outputPath(`tip-structure-${viewport.name}.png`);
      await page.screenshot({
        path: screenshot,
        fullPage: false,
      });
      await testInfo.attach(`tip-structure-${viewport.name}.png`, {
        path: screenshot,
        contentType: "image/png",
      });
    }
    await page.keyboard.press("Escape");
    await expect(content).toBeHidden();
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await expect(trigger).toBeFocused();
    expect(pageErrors).toEqual([]);
  });
}

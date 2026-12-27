import { expect, test } from "@playwright/test";
import { SKILL, SKILL_B, platformResponse } from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

for (const width of [375, 1280]) {
  test(`an owned skill menu keeps every continuation in keyboard order at ${width}px`, async ({
    page,
  }) => {
    await stubPlatform(page);
    const own = platformResponse("/skills").body as { skills: object[] };
    await page.route("**/skills?*", (route) =>
      route.fulfill({
        json: {
          ...own,
          skills: [
            own.skills[0],
            {
              ...own.skills[0],
              skill_id: SKILL_B,
              name: "Second owned skill",
              forked_from_skill_id: SKILL,
            },
          ],
          total: 2,
        },
      }),
    );
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/library");
    const menus = page.locator(".skill-menu");
    await expect(menus).toHaveCount(2);
    await menus.nth(0).locator("summary").focus();
    await page.keyboard.press("Enter");
    await expect(menus.nth(0)).toHaveAttribute("open", "");
    const menu = menus.nth(1);
    const trigger = menu.locator("summary");
    await trigger.focus();
    await page.keyboard.press("Enter");
    await expect(menu).toHaveAttribute("open", "");
    await expect(menus.nth(0)).not.toHaveAttribute("open", "");
    const destinations = [
      `/skills/${SKILL_B}/files`,
      `/skills/${SKILL_B}/package`,
      `/lab/test-cases?skill=${SKILL_B}`,
      `/skills/${SKILL}`,
    ];
    const links = menu.locator("a.skill-menu-item");
    await expect(links).toHaveCount(4);
    for (const [index, destination] of destinations.entries()) {
      await page.keyboard.press("Tab");
      await expect(links.nth(index)).toBeFocused();
      await expect(links.nth(index)).toHaveAttribute("href", destination);
    }
    await page.keyboard.press("Escape");
    await expect(menu).not.toHaveAttribute("open", "");
    await expect(trigger).toBeFocused();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await expect(links.nth(0)).toBeFocused();
    await page.screenshot({ path: test.info().outputPath("library-menu-keyboard.png") });
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(`http://127.0.0.1:4173/skills/${SKILL_B}/files`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });
}

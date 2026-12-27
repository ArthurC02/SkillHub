import { expect, test } from "@playwright/test";
import { RUN, platformResponse } from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

test("a changing relative timestamp stays outside live progress announcements", async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  const lastEventAt = new Date(Date.now() - 12_000).toISOString();
  await stubPlatform(page);
  await page.route(`**/runs/${RUN}/trace`, (route) => {
    const { body, status } = platformResponse(route.request().url());
    return route.fulfill({
      status,
      json: { ...(body as object), status: "running", last_event_at: lastEventAt },
    });
  });
  await page.goto(`/runs/${RUN}`);

  const notice = page.locator(".run-decision > .notice");
  const stage = notice.locator('p[role="status"]');
  const count = notice.locator('span[role="status"]');
  const time = notice.locator("time");
  await expect(stage).toContainText("進行中：執行中");
  await expect(count).toContainText("目前已記錄");
  await expect(time).toHaveAttribute("datetime", lastEventAt);

  const stageText = await stage.textContent();
  const countText = await count.textContent();
  const relativeTime = await time.textContent();
  expect(
    await time.evaluate((element) =>
      element.closest('[role="status"], [aria-live="polite"], [aria-live="assertive"]'),
    ),
  ).toBeNull();
  await expect.poll(() => time.textContent()).not.toBe(relativeTime);
  await expect(stage).toHaveText(stageText ?? "");
  await expect(count).toHaveText(countText ?? "");
  expect(pageErrors).toEqual([]);
});

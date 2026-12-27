import { expect, test } from "@playwright/test";
import { TEST_CASE, VERSION } from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

for (const width of [375, 1280]) {
  test(`the task-page jump reaches the existing run section at ${width}px without leaving the draft`, async ({
    page,
  }) => {
    await stubPlatform(page);
    await page.setViewportSize({ width, height: 900 });
    const dialogs: string[] = [];
    const preflightReads: string[] = [];
    const writes: string[] = [];
    page.on("dialog", async (dialog) => {
      dialogs.push(dialog.message());
      await dialog.dismiss();
    });
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname.endsWith("/runs/preflight")) preflightReads.push(url.pathname);
      if (request.method() !== "GET") writes.push(`${request.method()} ${url.pathname}`);
    });

    await page.goto(`/lab/test-cases/${TEST_CASE}?version=${VERSION}`);
    const prompt = page.getByLabel("任務提示（User Prompt）", { exact: true });
    await expect(prompt).toBeVisible();
    await prompt.fill("尚未儲存、仍要保留的任務提示");
    const before = new URL(page.url());

    await page.getByRole("link", { name: "前往試跑前確認", exact: true }).click();
    const target = page.getByRole("heading", {
      name: "下一步：試跑這個驗證設計",
      exact: true,
    });
    await expect(target).toBeInViewport();
    await expect(target).toBeFocused();
    await expect(prompt).toHaveValue("尚未儲存、仍要保留的任務提示");
    expect(new URL(page.url()).pathname).toBe(before.pathname);
    expect(new URL(page.url()).search).toBe(before.search);
    expect(new URL(page.url()).hash).toBe("#test-case-next-step-title");
    expect(dialogs).toEqual([]);
    expect(preflightReads).toEqual([]);
    expect(writes).toEqual([]);

    await page.keyboard.press("Tab");
    const runLink = page.getByRole("link", { name: "用這個版本試跑", exact: true });
    await expect(runLink).toBeFocused();
    expect(new URL(page.url()).searchParams.get("version")).toBe(VERSION);
    expect(dialogs).toEqual([]);
    expect(preflightReads).toEqual([]);
    expect(writes).toEqual([]);
  });
}

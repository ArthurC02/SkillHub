import { expect, test } from "@playwright/test";
import { SKILL, SKILL_VERSIONS, TEST_CASE } from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

for (const width of [375, 1280]) {
  test(`managing dataset files keeps the exact selected version by keyboard at ${width}px`, async ({
    page,
  }) => {
    await stubPlatform(page);
    await page.setViewportSize({ width, height: 900 });
    const version = SKILL_VERSIONS.versions[1].version_id;
    const writes: string[] = [];
    page.on("request", (request) => {
      if (request.method() !== "GET") writes.push(request.url());
    });
    await page.goto(`/lab/test-cases/${TEST_CASE}/datasets?version=${version}`);
    await expect(page.getByRole("button", { name: "上傳", exact: true })).toBeEnabled();
    const file = page.getByLabel("選擇檔案", { exact: true });
    const materials = page
      .getByRole("region", { name: "上傳前請先確認", exact: true })
      .getByRole("link");
    await file.focus();
    await page.keyboard.press("Tab");
    await expect(materials).toBeFocused();
    await expect(materials).toHaveAttribute(
      "href",
      `/lab/test-cases/${TEST_CASE}?version=${version}`,
    );
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(`/lab/test-cases/${TEST_CASE}?version=${version}`);
    await expect(page.getByRole("region", { name: "測試資料", exact: true })).toBeVisible();
    await expect(
      page
        .getByRole("region", { name: "目前驗證脈絡", exact: true })
        .getByRole("link", { name: "v1", exact: true }),
    ).toHaveAttribute("href", `/skills/${SKILL}/versions/${version}`);
    expect(writes).toEqual([]);
  });
}

import { expect, test } from "@playwright/test";
import {
  OWN_PUBLICATION,
  OWN_PUBLICATIONS,
  SKILL,
  VERSION,
} from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

const RULE =
  "名稱規則：1～64 字元，只能是小寫英文字母、數字與連字號（-），開頭與結尾必須是英數字，不能有連續兩個連字號。";

for (const width of [375, 1280]) {
  for (const valid of ["x", "a".repeat(64), "  draft-name  "]) {
    test(`first publication explains and checks names before submitting ${valid.trim().length} characters at ${width}px`, async ({
      page,
    }) => {
      await stubPlatform(page);
      await page.setViewportSize({ width, height: 900 });
      const writes: unknown[] = [];
      let published = false;
      const publication = { ...OWN_PUBLICATION, name: valid.trim() };
      await page.route(`**/skills/${SKILL}/publication`, (route) => {
        if (route.request().method() === "POST") {
          writes.push(route.request().postDataJSON());
          published = true;
          return route.fulfill({ status: 201, json: publication });
        }
        return published
          ? route.fulfill({ json: publication })
          : route.fulfill({ status: 404, json: { error: "not found" } });
      });
      await page.route("**/me/publications", (route) => route.fulfill({ json: OWN_PUBLICATIONS }));
      await page.goto(`/skills/${SKILL}/versions/${VERSION}`);
      const section = page.getByRole("region", { name: "發佈", exact: true });
      const name = section.getByLabel("發佈名稱", { exact: true });
      const submit = section.getByRole("button", { name: "發佈 v2", exact: true });
      await expect(name).toHaveValue("PDF Summariser");
      await expect(name).toHaveAccessibleDescription(
        `首次發佈後，這個小工具的發佈名稱就不能更改。 ${RULE}`,
      );
      await expect(section.getByText(RULE, { exact: false })).toBeVisible();
      for (const invalid of ["PDF Summariser", "my_name", "-name", "name-", "a--b", "摘要", ""]) {
        await name.fill(invalid);
        expect(await name.evaluate((input: HTMLInputElement) => input.checkValidity())).toBe(false);
        await submit.click();
        await expect(name).toBeFocused();
        expect(writes).toEqual([]);
      }
      await name.fill("a".repeat(65));
      await expect(name).toHaveValue("a".repeat(64));
      expect(writes).toEqual([]);
      await page.screenshot({ path: test.info().outputPath("publication-name-guidance.png") });
      await name.fill(valid);
      expect(await name.evaluate((input: HTMLInputElement) => input.checkValidity())).toBe(true);
      await name.press("Enter");
      await expect(section.getByRole("status").filter({ hasText: "狀態：已發佈" })).toBeVisible();
      expect(writes).toEqual([{ name: valid.trim(), version_id: VERSION, rights_attested: false }]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    });
  }
}

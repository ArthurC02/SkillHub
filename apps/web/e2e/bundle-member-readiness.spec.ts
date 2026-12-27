import AxeBuilder from "./axe";
import { expect, test } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import {
  VERSION,
  SKILL,
  OWN_BUNDLE,
  SKILL_VERSIONS,
  platformResponse,
} from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

for (const uppercaseResponse of [false, true]) {
  test(`Bundle UUID ${uppercaseResponse ? "response" : "link"} case selects and creates the exact older member`, async ({
    page,
  }, info) => {
    await stubPlatform(page);
    await page.setViewportSize({ width: 375, height: 900 });
    const id = "ab12cd34-ef56-4789-8abc-0123456789ab";
    const saved = uppercaseResponse ? id.toUpperCase() : id;
    const linked = uppercaseResponse ? id : id.toUpperCase();
    const older = { ...SKILL_VERSIONS.versions[1], version_id: saved };
    const createdBundle = {
      ...OWN_BUNDLE,
      bundle: "case-bundle",
      version: "1.0.0",
      description: "Exact older member",
      members: [
        { ...OWN_BUNDLE.members[0], skill_version_id: saved, version_number: older.version_number },
      ],
    };
    let created = false;
    const writes: unknown[] = [];
    await page.route("**/skills?*", (route) => {
      const rows = (platformResponse(route.request().url()).body as { skills: unknown[] }).skills;
      return route.fulfill({
        json: { skills: rows.slice(0, 1), total: 1, limit: 24, truncated: false },
      });
    });
    await page.route(`**/skills/${SKILL}/versions`, (route) =>
      route.fulfill({ json: { versions: [SKILL_VERSIONS.versions[0], older] } }),
    );
    await page.route("**/me/bundles", (route) => {
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON();
        writes.push(body);
        expect(body).toEqual({
          name: "case-bundle",
          version: "1.0.0",
          description: "Exact older member",
          member_version_ids: [saved],
        });
        created = true;
        return route.fulfill({ status: 201, json: createdBundle });
      }
      return route.fulfill({ json: { bundles: created ? [createdBundle] : [] } });
    });
    let finishOverview!: () => void;
    const heldOverview = new Promise<void>((resolve) => {
      finishOverview = resolve;
    });
    await page.route("**/me/bundles/overview", async (route) => {
      await heldOverview;
      return route.fulfill({ json: { bundles: [] } });
    });
    await page.goto(`/workspace/downloads?bundleVersion=${linked}`);
    const section = page.locator("#bundle-workspace");
    const form = section.locator("form.bundle-form");
    const member = form.locator(".bundle-member select");
    await expect(member).toHaveValue(saved);
    await expect(member).toBeFocused();
    await expect(member.locator("option:checked")).toContainText("v1");
    await expect(section).not.toContainText("無法確認要接續的 Version");
    expect(new URL(page.url()).searchParams.get("bundleVersion")).toBe(linked);
    expect(writes).toEqual([]);
    await page.screenshot({ path: info.outputPath("bundle-identity-selected-phone.png") });
    await form.locator("input").nth(0).fill("case-bundle");
    await form.locator("input").nth(1).fill("1.0.0");
    await form.locator("textarea").fill("Exact older member");
    await form.getByRole("button", { name: "建立", exact: true }).click();
    await expect(section).toContainText("已建立 case-bundle v1.0.0");
    const createdVersion = section.locator('.bundle-version-item[tabindex="-1"]');
    try {
      await expect(createdVersion).toBeVisible();
      await expect(createdVersion).not.toBeFocused();
    } finally {
      finishOverview();
    }
    await expect(createdVersion).toBeFocused();
    await expect
      .poll(() =>
        createdVersion.evaluate((element) => {
          const bounds = element.getBoundingClientRect();
          const header = document.querySelector(".app-header")!.getBoundingClientRect().bottom;
          return bounds.top - header;
        }),
      )
      .toBeGreaterThanOrEqual(0);
    await expect
      .poll(() =>
        createdVersion.evaluate((element) => innerHeight - element.getBoundingClientRect().bottom),
      )
      .toBeGreaterThanOrEqual(0);
    expect(writes).toHaveLength(1);
    expect(
      (await new AxeBuilder({ page }).include("#bundle-workspace").analyze()).violations,
    ).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: info.outputPath("bundle-identity-created-phone.png") });
  });
}

for (const width of [375, 1280]) {
  for (const state of ["paused", "fetching"]) {
    for (const focus of ["new member", "edited field"]) {
      test(`Bundle member pagination that is ${state} preserves the draft and focuses the ${focus} at ${width}px`, async ({
        page,
      }, info) => {
        await stubPlatform(page);
        const base = (platformResponse("/skills").body as { skills: Record<string, unknown>[] })
          .skills[0];
        const rows = Array.from({ length: 25 }, (_, index) => ({
          ...base,
          skill_id:
            index === 0
              ? base.skill_id
              : `a0000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
          name: `Bundle member ${index + 1}`,
        }));
        let finish!: () => void;
        const held = new Promise<void>((resolve) => {
          finish = resolve;
        });
        const offsets: number[] = [];
        const writes: string[] = [];
        page.on("request", (request) => {
          if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) writes.push(request.url());
        });
        await page.route("**/skills?*", async (route) => {
          const offset = Number(new URL(route.request().url()).searchParams.get("offset"));
          offsets.push(offset);
          if (offset > 0) await held;
          await route.fulfill({
            json: {
              skills: rows.slice(offset, offset + 24),
              limit: 24,
              total: 25,
              truncated: offset === 0,
            },
          });
        });
        await page.setViewportSize({ width, height: 900 });
        await page.goto(`/workspace/downloads?bundleVersion=${VERSION}`);
        const section = page.locator("#bundle-workspace");
        const form = section.locator(".bundle-form");
        const member = form.locator(`[data-bundle-version="${VERSION}"]`);
        const create = form.getByRole("button", { name: "建立", exact: true });
        const more = section.getByRole("button", { name: "載入更多小工具", exact: true });
        try {
          await expect(member).toHaveValue(VERSION);
          await expect(create).toBeEnabled();
          await form.getByLabel("名稱", { exact: true }).fill("kept-bundle");
          await form.getByLabel("版本（semver，例如 1.0.0）", { exact: true }).fill("1.2.0");
          await form.getByLabel("說明", { exact: true }).fill("保留這段描述");
          if (state === "paused") await page.context().setOffline(true);
          await more.click();
          const status = section.locator("#bundle-members-read-status");
          await expect(create).toBeDisabled();
          await expect(member).toBeDisabled();
          if (state === "paused") await expect(more).toBeDisabled();
          await expect(status).toContainText(
            state === "paused" ? "等待連線" : "載入可加入 Bundle 的版本中",
          );
          await expect(member).toHaveAccessibleDescription(
            state === "paused" ? /等待連線/ : /載入可加入 Bundle 的版本中/,
          );
          await expect(section).not.toContainText("還沒有可以選的小工具");
          const pendingA11y = await new AxeBuilder({ page }).include("#bundle-workspace").analyze();
          await writeFile(info.outputPath("pending-a11y.json"), JSON.stringify(pendingA11y));
          expect(pendingA11y.violations).toEqual([]);
          expect(pendingA11y.incomplete).toEqual([]);
          await page.screenshot({ path: info.outputPath("pending.png") });
          if (focus === "edited field")
            await form.getByLabel("名稱", { exact: true }).fill("continued-bundle");
          await page.context().setOffline(false);
          finish();
          await expect(create).toBeEnabled();
          await expect(member).toBeEnabled();
          await expect(member).toHaveValue(VERSION);
          await expect(form.getByLabel("名稱", { exact: true })).toHaveValue(
            focus === "edited field" ? "continued-bundle" : "kept-bundle",
          );
          await expect(form.getByLabel("說明", { exact: true })).toHaveValue("保留這段描述");
          await expect(status).toHaveCount(0);
          await expect(more).toHaveCount(0);
          await expect(
            focus === "edited field"
              ? form.getByLabel("名稱", { exact: true })
              : form.locator("#bundle-member-a0000000-0000-4000-8000-000000000024"),
          ).toBeFocused();
          expect(offsets).toEqual([0, 24]);
          expect(writes).toEqual([]);
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          ).toBe(true);
          const recoveredA11y = await new AxeBuilder({ page })
            .include("#bundle-workspace")
            .analyze();
          await writeFile(info.outputPath("recovered-a11y.json"), JSON.stringify(recoveredA11y));
          expect(recoveredA11y.violations).toEqual([]);
          expect(recoveredA11y.incomplete).toEqual([]);
          await page.screenshot({ path: info.outputPath("recovered.png") });
        } finally {
          finish();
          await page.context().setOffline(false);
        }
      });
    }
  }
}

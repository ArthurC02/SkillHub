import AxeBuilder from "./axe";
import { expect, test, type Page } from "@playwright/test";
import {
  OWN_BUNDLE,
  OWN_PUBLICATION,
  PUBLISHER,
  ARTIFACT,
  platformResponse,
} from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

async function stubCollectionFailure(page: Page, action: "publish" | "delist", invalid: boolean) {
  await stubPlatform(page);
  const own = (platformResponse("/skills").body as { skills: object[] }).skills[0];
  await page.route("**/skills?*", (route) =>
    route.fulfill({
      json: {
        skills: OWN_BUNDLE.members.map((member) => ({
          ...own,
          skill_id: member.skill_id,
          name: member.name,
        })),
        total: OWN_BUNDLE.members.length,
        limit: 24,
        truncated: false,
      },
    }),
  );
  for (const member of OWN_BUNDLE.members) {
    await page.route(`**/api/skills/${member.skill_id}?*`, (route) =>
      route.fulfill({
        json: {
          ...(platformResponse(route.request().url()).body as object),
          redistribution: { value: "generated", label: "平台生成", note: "" },
        },
      }),
    );
  }
  const publication = {
    publisher: PUBLISHER,
    name: OWN_BUNDLE.bundle,
    address: `/p/${PUBLISHER}/${OWN_BUNDLE.bundle}`,
    status: "published",
    status_changed_at: OWN_BUNDLE.created_at,
    latest_release: {
      bundle_version: OWN_BUNDLE.version,
      content_hash: OWN_BUNDLE.content_hash,
      released_at: OWN_BUNDLE.created_at,
    },
    availability: OWN_PUBLICATION.availability,
    acquisition: OWN_PUBLICATION.acquisition,
  };
  let failing = false;
  let completed = false;
  let reads = 0;
  const writes: { method: string; path: string; body: unknown }[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  page.on("request", (request) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method()))
      writes.push({
        method: request.method(),
        path: new URL(request.url()).pathname,
        body: request.postDataJSON(),
      });
  });
  await page.route("**/me/bundles", (route) => {
    reads++;
    if (failing)
      return route.fulfill({
        status: invalid ? 200 : 503,
        json: invalid ? null : { error: "unavailable" },
      });
    return route.fulfill({
      json: { bundles: [OWN_BUNDLE, { ...OWN_BUNDLE, version: "1.0.0" }] },
    });
  });
  await page.route("**/me/bundles/overview", (route) =>
    route.fulfill({
      json: {
        bundles: [
          {
            bundle: OWN_BUNDLE.bundle,
            latest_version: OWN_BUNDLE,
            publication: {
              ...publication,
              status: action === "delist" && completed ? "delisted" : "published",
            },
          },
        ],
      },
    }),
  );
  await page.route(`**/me/bundles/${OWN_BUNDLE.bundle}/publication`, async (route) => {
    expect(route.request().method()).toBe(action === "publish" ? "POST" : "DELETE");
    await gate;
    completed = true;
    return route.fulfill({ status: 503, json: { error: "unavailable" } });
  });
  return {
    release,
    writes,
    reads: () => reads,
    fail: () => {
      failing = true;
    },
    recover: () => {
      failing = false;
    },
  };
}

for (const action of ["publish", "delist"] as const) {
  for (const timing of ["pending", "settled"] as const) {
    for (const invalid of [false, true]) {
      test(`Bundle ${action} retains ${timing} outcome through ${invalid ? "unreadable" : "unavailable"} versions at 375px`, async ({
        page,
      }, info) => {
        await page.setViewportSize({ width: 375, height: 900 });
        const fixture = await stubCollectionFailure(page, action, invalid);
        try {
          await page.goto("/workspace/downloads");
          const section = page.locator("#bundle-workspace");
          const card = section.locator(`article[aria-labelledby="bundle-${OWN_BUNDLE.bundle}"]`);
          const attestations = card.getByRole("checkbox");
          await expect(attestations).toHaveCount(2);
          await expect(attestations.nth(0)).not.toBeChecked();
          await expect(attestations.nth(1)).not.toBeChecked();
          await attestations.nth(0).check();
          if (action === "delist")
            await card.getByRole("button", { name: "撤回", exact: true }).click();
          await card
            .getByRole("button", {
              name: action === "publish" ? "發佈 v1.1.0" : "確認撤回",
              exact: true,
            })
            .click();
          await expect.poll(() => fixture.writes.length).toBe(1);
          const operation = action === "publish" ? "發佈" : "撤回";
          const outcome = section
            .getByRole("alert")
            .filter({ hasText: `${operation}「${OWN_BUNDLE.bundle}」` });
          if (timing === "settled") {
            fixture.release();
            await expect(outcome).toContainText(`尚未確認${operation}是否已完成`);
          }
          fixture.fail();
          await section.getByRole("button", { name: "重新整理", exact: true }).click();
          await expect(
            section.getByRole("alert").filter({ hasText: "暫時無法讀取Bundle 清單" }),
          ).toBeVisible();
          await expect(card).toHaveCount(0);
          await expect(
            section.getByRole("button", { name: /^(?:發佈 v|匯出 v|撤回$)/ }),
          ).toHaveCount(0);
          if (timing === "pending") {
            await expect(
              section
                .getByRole("status")
                .filter({ hasText: `正在送出或核對「${OWN_BUNDLE.bundle}」` }),
            ).toBeVisible();
            fixture.release();
          }
          await expect(outcome).toContainText(`尚未確認${operation}是否已完成`);
          await expect
            .poll(() =>
              outcome.evaluate((element) => {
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
            {
              method: action === "publish" ? "POST" : "DELETE",
              path: `/me/bundles/${OWN_BUNDLE.bundle}/publication`,
              body: action === "publish" ? { version: "1.1.0", rights_attested: true } : null,
            },
          ]);
          await page.screenshot({ path: info.outputPath("bundle-collection-unconfirmed.png") });
          fixture.recover();
          await section.getByRole("button", { name: "再試一次", exact: true }).click();
          await expect(card).toBeVisible();
          await expect(attestations.nth(0)).toBeChecked();
          await expect(attestations.nth(1)).not.toBeChecked();
          await expect(card.getByRole("alert")).toContainText(`尚未確認${operation}是否已完成`);
          expect(fixture.writes).toHaveLength(1);
          expect(fixture.reads()).toBe(3);
          await expect(page.locator("#bundle-workspace-heading")).toBeFocused();
          const report = await new AxeBuilder({ page }).include("main").analyze();
          expect(report.violations).toEqual([]);
          expect(report.incomplete).toEqual([]);
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          ).toBe(true);
          await page.screenshot({ path: info.outputPath("bundle-collection-recovered.png") });
        } finally {
          fixture.release();
        }
      });
    }
  }
}

for (const outcome of ["confirmed", "unknown", "refused"] as const) {
  for (const timing of ["pending", "settled"] as const) {
    for (const invalid of [false, true]) {
      test(`Bundle export retains ${timing} ${outcome} result through ${invalid ? "unreadable" : "unavailable"} versions at 375px`, async ({
        page,
      }, info) => {
        await page.setViewportSize({ width: 375, height: 900 });
        const fixture = await stubCollectionFailure(page, "publish", invalid);
        let finish!: () => void;
        const gate = new Promise<void>((resolve) => {
          finish = resolve;
        });
        await page.route(`**/me/bundles/${OWN_BUNDLE.bundle}/export?*`, async (route) => {
          expect(route.request().method()).toBe("POST");
          expect(new URL(route.request().url()).searchParams.get("version")).toBe("1.0.0");
          await gate;
          await route.fulfill({
            status: outcome === "confirmed" ? 201 : outcome === "unknown" ? 503 : 409,
            json:
              outcome === "confirmed"
                ? {
                    artifact_id: ARTIFACT,
                    file_name: "older-plugin.zip",
                    size_bytes: 100,
                    content_hash: "sha256:artifact",
                    expires_at: "2099-01-01T00:00:00Z",
                    duplicate: false,
                    content_url: `/downloads/${ARTIFACT}/content`,
                  }
                : { error: "unavailable" },
          });
        });
        try {
          await page.goto("/workspace/downloads");
          const section = page.locator("#bundle-workspace");
          const card = section.locator(`article[aria-labelledby="bundle-${OWN_BUNDLE.bundle}"]`);
          const result = section.getByRole("group", {
            name: "pdf-toolkit v1.0.0 的匯出結果",
            exact: true,
          });
          const phrase =
            outcome === "confirmed"
              ? "下載 older-plugin.zip"
              : outcome === "unknown"
                ? "下載結果尚未確認"
                : "匯出沒有完成";
          await card.getByRole("button", { name: "匯出 v1.0.0 Plugin", exact: true }).click();
          await expect.poll(() => fixture.writes.length).toBe(1);
          if (timing === "settled") {
            finish();
            await expect(result).toContainText(phrase);
          }
          fixture.fail();
          await section.getByRole("button", { name: "重新整理", exact: true }).click();
          await expect(
            section.getByRole("alert").filter({ hasText: "暫時無法讀取Bundle 清單" }),
          ).toBeVisible();
          await expect(card).toHaveCount(0);
          await expect(
            section.getByRole("button", { name: /^(?:發佈 v|匯出 v|撤回$)/ }),
          ).toHaveCount(0);
          const draft = section.locator(".bundle-form input").first();
          if (timing === "pending") {
            await expect(result).toContainText("正在匯出「pdf-toolkit」v1.0.0 Plugin");
            await section.locator(".bundle-create > summary").click();
            await draft.focus();
            await expect(draft).toBeFocused();
            finish();
          }
          await expect(result).toContainText(phrase);
          if (timing === "pending") await expect(draft).toBeFocused();
          else {
            await expect(result).toBeFocused();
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
          }
          if (outcome === "confirmed") {
            await expect(
              result.getByRole("link", { name: "下載 older-plugin.zip" }),
            ).toHaveAttribute("href", `/downloads/${ARTIFACT}/content`);
            await expect(result.getByRole("link", { name: "查看這次交付紀錄" })).toHaveAttribute(
              "href",
              `/workspace/downloads?artifact=${ARTIFACT}`,
            );
            await expect(result.locator("time")).toHaveCount(1);
          } else if (outcome === "unknown") {
            await expect(result.getByRole("link", { name: "另開交付紀錄核對" })).toHaveAttribute(
              "target",
              "_blank",
            );
          }
          expect(fixture.writes).toEqual([
            { method: "POST", path: "/me/bundles/pdf-toolkit/export", body: null },
          ]);
          await page.screenshot({ path: info.outputPath("bundle-export-read-unavailable.png") });
          fixture.recover();
          await section.getByRole("button", { name: "再試一次", exact: true }).click();
          await expect(card).toBeVisible();
          await expect(result).toContainText(phrase);
          await expect(section.getByRole("group", { name: /的匯出結果$/ })).toHaveCount(1);
          expect(fixture.writes).toHaveLength(1);
          const report = await new AxeBuilder({ page }).include("main").analyze();
          expect(report.violations).toEqual([]);
          expect(report.incomplete).toEqual([]);
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          ).toBe(true);
          await page.screenshot({ path: info.outputPath("bundle-export-recovered.png") });
        } finally {
          finish();
          fixture.release();
        }
      });
    }
  }
}

for (const timing of ["before", "after"] as const) {
  test(`Bundle publication respects export focus moved ${timing} collection failure at 375px`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 375, height: 900 });
    const fixture = await stubCollectionFailure(page, "publish", false);
    let finishRead!: () => void;
    const reader = new Promise<void>((resolve) => {
      finishRead = resolve;
    });
    await page.route(`**/me/bundles/${OWN_BUNDLE.bundle}/export?*`, (route) =>
      route.fulfill({
        status: 201,
        json: {
          artifact_id: ARTIFACT,
          file_name: "older-plugin.zip",
          size_bytes: 100,
          content_hash: "sha256:artifact",
          expires_at: "2099-01-01T00:00:00Z",
          duplicate: false,
          content_url: `/downloads/${ARTIFACT}/content`,
        },
      }),
    );
    try {
      await page.goto("/workspace/downloads");
      const section = page.locator("#bundle-workspace");
      const card = section.locator(`article[aria-labelledby="bundle-${OWN_BUNDLE.bundle}"]`);
      await card.getByRole("checkbox").first().check();
      await card.getByRole("button", { name: "發佈 v1.1.0", exact: true }).click();
      await card.getByRole("button", { name: "匯出 v1.0.0 Plugin", exact: true }).click();
      const result = section.getByRole("group", {
        name: "pdf-toolkit v1.0.0 的匯出結果",
        exact: true,
      });
      await expect(result).toContainText("下載 older-plugin.zip");
      await page.route("**/me/bundles", async (route) => {
        await reader;
        await route.fulfill({ status: 503, json: { error: "unavailable" } });
      });
      await section.getByRole("button", { name: "重新整理", exact: true }).click();
      if (timing === "before") await result.focus();
      finishRead();
      await expect(
        section.getByRole("alert").filter({ hasText: "暫時無法讀取Bundle 清單" }),
      ).toBeVisible();
      if (timing === "after") await result.focus();
      await expect(result).toBeFocused();
      fixture.release();
      await expect(
        section.getByRole("alert").filter({ hasText: "尚未確認發佈是否已完成" }),
      ).toBeVisible();
      await expect(result).toBeFocused();
      expect(fixture.writes).toEqual([
        {
          method: "POST",
          path: "/me/bundles/pdf-toolkit/publication",
          body: { version: "1.1.0", rights_attested: true },
        },
        { method: "POST", path: "/me/bundles/pdf-toolkit/export", body: null },
      ]);
      await page.screenshot({ path: info.outputPath("bundle-overlapping-results.png") });
    } finally {
      finishRead();
      fixture.release();
    }
  });
}

import AxeBuilder from "./axe";
import { expect, test } from "@playwright/test";
import { OWN_BUNDLE, OWN_PUBLICATION, PUBLISHER } from "../src/testing/fixtures/platform";
import type { OwnerBundleSummary } from "../src/features/publishing/publishing.service";
import { stubPlatform } from "./stub";

for (const mode of ["read failure", "offline signal"] as const) {
  test(`Bundle withdrawal outcome survives ${mode} at 375px`, async ({ page }, info) => {
    await stubPlatform(page);
    await page.setViewportSize({ width: 375, height: 900 });
    const owner = {
      bundle: OWN_BUNDLE.bundle,
      latest_version: OWN_BUNDLE,
      publication: {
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
      },
    } satisfies OwnerBundleSummary;
    const original = { bundles: [owner] };
    const changed = {
      bundles: original.bundles.map((row) =>
        row.bundle === owner.bundle
          ? {
              ...row,
              publication: {
                ...row.publication!,
                status: "delisted",
                availability: {
                  value: "delisted",
                  label: "作者已撤回",
                  note: "作者撤回了這個發佈物，這一頁不再提供它的內容。",
                },
                acquisition: {
                  available: false,
                  note: "作者撤回了這個發佈物，這一頁不再提供它的內容。",
                },
              },
            }
          : row,
      ),
    };
    let sent = false;
    let reads = 0;
    const writes: string[] = [];
    await page.route("**/me/bundles", (route) =>
      route.fulfill({ json: { bundles: [OWN_BUNDLE] } }),
    );
    page.on("request", (request) => {
      if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) writes.push(request.url());
    });
    await page.route(`**/me/bundles/${owner.bundle}/publication`, async (route) => {
      expect(route.request().method()).toBe("DELETE");
      sent = true;
      if (mode === "offline signal")
        await page.evaluate(() => window.dispatchEvent(new Event("offline")));
      return route.fulfill({ status: 503, json: { error: "unavailable" } });
    });
    await page.route("**/me/bundles/overview", (route) => {
      reads++;
      if (mode === "read failure" && sent && reads === 2)
        return route.fulfill({ status: 503, json: { error: "unavailable" } });
      return route.fulfill({ json: sent ? changed : original });
    });
    await page.goto("/workspace/downloads");
    const card = page.locator(`article[aria-labelledby="bundle-${owner.bundle}"]`);
    await card.getByRole("button", { name: "撤回", exact: true }).click();
    await expect(card.locator(".confirm-scope")).toContainText(owner.publication!.address);
    await expect(card.locator(".confirm-scope")).toContainText("既有取得副本");
    expect(writes).toEqual([]);
    await card.getByRole("button", { name: "確認撤回", exact: true }).click();
    const outcome = card.getByRole("alert").filter({ hasText: "尚未確認撤回是否已完成" });
    try {
      await expect(outcome).toContainText(owner.bundle);
      await expect(outcome).not.toContainText("上面的狀態已重新讀取");
      await expect
        .poll(() =>
          outcome.evaluate((element) => {
            const bounds = element.getBoundingClientRect();
            return (
              bounds.top >= document.querySelector(".app-header")!.getBoundingClientRect().bottom &&
              bounds.bottom <= innerHeight
            );
          }),
        )
        .toBe(true);
      if (mode === "offline signal") {
        await expect(card.getByRole("button", { name: "確認撤回", exact: true })).toBeDisabled();
        const blocked = card.getByRole("button", { name: "確認發佈狀態後可操作", exact: true });
        expect(await blocked.count()).toBeGreaterThan(0);
        for (const button of await blocked.all()) await expect(button).toBeDisabled();
        await expect(page.locator("#bundle-workspace")).toContainText("等待連線");
      } else {
        await expect(
          page.getByRole("alert").filter({ hasText: "暫時無法讀取Bundle 發佈概覽" }),
        ).toBeVisible();
      }
      expect(writes).toHaveLength(1);
      expect(new URL(writes[0]).pathname).toBe(`/me/bundles/${owner.bundle}/publication`);
      await page.screenshot({ path: info.outputPath("bundle-unconfirmed-phone.png") });
      if (mode === "offline signal")
        await page.evaluate(() => window.dispatchEvent(new Event("online")));
      else await page.getByRole("button", { name: "再試一次", exact: true }).click();
      await expect(card.getByRole("status").filter({ hasText: /^已撤回$/ })).toBeVisible();
      await expect(outcome).toBeVisible();
      expect(writes).toHaveLength(1);
      expect(reads).toBeGreaterThanOrEqual(mode === "read failure" ? 3 : 2);
      expect((await new AxeBuilder({ page }).include("main").analyze()).violations).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await page.screenshot({ path: info.outputPath("bundle-reconciled-phone.png") });
    } finally {
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
    }
  });
}

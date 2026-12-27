import { setOffline } from "./offline";
import AxeBuilder from "./axe";
import { writeFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import {
  platformResponse,
  PUBLISHER,
  PUBLICATION,
  OWN_PUBLICATIONS,
  SKILL,
  VERSION,
  TEST_CASE,
  ARTIFACT,
  ARTIFACT_ROW,
} from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

const lists = [
  {
    name: "Library",
    url: "/library",
    path: "/skills",
    pattern: "**/skills?*",
    key: "skills",
    empty: "資產庫還沒有任何小工具",
    what: "資產庫內容",
    selector: ".skill-grid > li",
    heading: "workspace-skills-heading",
    scope: "main",
    refresh: true,
  },
  {
    name: "publications",
    url: "/workspace/downloads",
    path: "/me/publications",
    pattern: "**/me/publications",
    key: "publications",
    empty: "還沒有任何小工具 Publication",
    what: "小工具發佈清單",
    selector: "#skill-publications .download-list > li",
    heading: "publication-overview-title",
    scope: "#skill-publications",
    refresh: true,
  },
  {
    name: "Catalog",
    url: "/",
    path: "/api/skills/catalog?limit=100",
    pattern: "**/api/skills/catalog?*",
    key: "results",
    empty: "目錄裡還沒有任何東西",
    what: "目錄",
    selector: ".catalog-skill-card",
    heading: "catalog-search-heading",
    scope: "main",
    refresh: false,
  },
  {
    name: "runs",
    url: "/workspace/runs",
    path: "/runs",
    pattern: "**/runs?*",
    key: "runs",
    empty: "目前沒有可顯示的試跑紀錄",
    what: "試跑活動",
    selector: "main [data-role=evidence] > li",
    heading: "workspace-runs-heading",
    scope: "main",
    refresh: false,
  },
  {
    name: "test cases",
    url: "/lab/test-cases",
    path: "/test-cases",
    pattern: "**/test-cases?*",
    key: "test_cases",
    empty: "還沒有測試題。",
    what: "測試題",
    selector: ".test-case-index [data-role=evidence] > li",
    heading: "existing-test-cases-heading",
    scope: ".test-case-index",
    refresh: true,
  },
  {
    name: "history",
    url: `/lab/test-cases/${TEST_CASE}`,
    path: "/runs",
    pattern: "**/runs?*",
    key: "runs",
    empty: "尚無執行。",
    what: "執行歷史",
    selector: ".test-case-history-panel [data-role=evidence] > li",
    heading: "test-case-history-heading",
    scope: ".test-case-history-panel",
    refresh: false,
  },
  {
    name: "version evidence",
    url: `/skills/${SKILL}/versions/${VERSION}`,
    path: "/runs",
    pattern: "**/runs?*",
    key: "runs",
    empty: "這個版本還沒有試跑紀錄。",
    what: "這個版本的試跑證據",
    selector: 'section[aria-labelledby="version-evidence-title"] [data-role=evidence] > li',
    heading: "version-evidence-title",
    scope: 'section[aria-labelledby="version-evidence-title"]',
    refresh: false,
  },
  {
    name: "downloads",
    url: "/workspace/downloads",
    path: "/downloads",
    pattern: "**/downloads",
    key: "downloads",
    empty: "目前沒有可顯示的套件",
    what: "下載紀錄",
    selector: "#delivery-history .download-list > li",
    heading: "delivery-history-heading",
    scope: "#delivery-history",
    refresh: false,
  },
  {
    name: "workspace graders",
    url: "/lab/graders",
    path: "/evaluation/graders",
    pattern: "**/evaluation/graders",
    key: "graders",
    empty: "還沒有評分器。",
    what: "評分器",
    selector: ".criterion-list > li",
    heading: "grader-list-heading",
    scope: "main",
    refresh: true,
  },
  {
    name: "platform graders",
    url: "/admin/graders",
    path: "/admin/evaluation/graders",
    pattern: "**/admin/evaluation/graders",
    key: "graders",
    empty: "還沒有評分器。",
    what: "評分器",
    selector: ".criterion-list > li",
    heading: "grader-list-heading",
    scope: "main",
    refresh: true,
  },
];

async function verifyLayout(page: Page, state: string) {
  await page.evaluate(() => window.scrollTo(0, 0));
  const result = await new AxeBuilder({ page }).analyze();
  const path = test.info().outputPath(`${state}-accessibility.json`);
  await writeFile(path, JSON.stringify(result));
  await test.info().attach(`${state}-accessibility`, { path, contentType: "application/json" });
  expect(result.violations).toEqual([]);
  for (const review of result.incomplete) {
    expect(review.id).toBe("color-contrast");
    for (const node of review.nodes) {
      expect(node.html, JSON.stringify(node)).toContain('aria-hidden="true"');
      expect(node.target).toHaveLength(1);
      expect(node.target[0]).toMatch(
        /(?:\.door-mono|\.skill-mono|\.skill-menu-caret|\.skill-card-validation > span)/,
      );
      const message = node.html.includes('class="skill-mono"') ? "shortTextContent" : "nonBmp";
      expect(node.any.every((check) => check.data?.messageKey === message)).toBe(true);
    }
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath(`${state}.png`), fullPage: true });
}

for (const list of lists) {
  for (const stillEmpty of [false, true]) {
    test(`${list.name} confirms a cached empty list through a failed reread and offline recovery to ${stillEmpty ? "empty" : "populated"}`, async ({
      page,
    }) => {
      await stubPlatform(page);
      await page.setViewportSize({ width: 375, height: 900 });
      let reads = 0;
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const original = platformResponse(list.path).body as Record<string, unknown>;
      const rows = original[list.key] as unknown[];
      expect(rows.length).toBeGreaterThan(0);
      await page.route(list.pattern, async (route) => {
        if (route.request().resourceType() === "document") return route.fallback();
        const countRead =
          list.name !== "Catalog" ||
          new URL(route.request().url()).searchParams.get("limit") === "100";
        if (countRead) reads += 1;
        if (countRead && reads === 2) {
          await gate;
          return route.fulfill({ status: 503, json: { error: "service unavailable" } });
        }
        const present = reads > 2 && !stillEmpty;
        return route.fulfill({
          json: {
            ...original,
            [list.key]: present ? [rows[0]] : [],
            total: present ? 1 : 0,
            truncated: false,
            limit: 24,
          },
        });
      });
      try {
        await page.goto(list.url);
        await expect(page.getByText(list.empty, { exact: false })).toBeVisible();
        await page.locator('a[href="/policy"]').first().click();
        await expect(
          page.getByRole("heading", { name: "資料保存政策", exact: true }),
        ).toBeVisible();
        await page.goBack();
        await expect.poll(() => reads).toBe(2);
        const scope = page.locator(list.scope);
        await expect(page.getByText(list.empty, { exact: false })).toHaveCount(0);
        await expect(
          scope.getByRole("status").filter({ hasText: `載入${list.what}中` }),
        ).toBeVisible();
        if (list.refresh)
          await expect(
            scope.getByRole("button", { name: "重新整理中…", exact: true }),
          ).toBeDisabled();
        await verifyLayout(page, "confirming");
        release();
        await expect(
          scope.getByRole("alert").filter({ hasText: `暫時無法讀取${list.what}` }),
        ).toBeVisible();
        await expect(page.getByText(list.empty, { exact: false })).toHaveCount(0);
        await setOffline(page, true);
        await scope.getByRole("button", { name: "再試一次", exact: true }).focus();
        await page.keyboard.press("Enter");
        await expect(
          scope.getByRole("status").filter({ hasText: `等待連線以讀取${list.what}` }),
        ).toBeVisible();
        await expect(
          scope.getByRole("button", { name: "重新讀取中…", exact: true }),
        ).toBeDisabled();
        await expect(page.getByText(list.empty, { exact: false })).toHaveCount(0);
        expect(reads).toBe(2);
        await verifyLayout(page, "paused");
        await setOffline(page, false);
        if (stillEmpty)
          await expect(scope.getByRole("status").filter({ hasText: list.empty })).toBeVisible();
        else await expect(page.locator(list.selector)).toHaveCount(1);
        await expect(scope.getByRole("alert")).toHaveCount(0);
        await expect(scope.locator("[data-loading]")).toHaveCount(0);
        expect(reads).toBe(3);
        await verifyLayout(page, "confirmed");
      } finally {
        release();
        await setOffline(page, false);
      }
    });
  }
}

for (const list of lists) {
  test(`${list.name} waits for connectivity before reconfirming its cached empty snapshot`, async ({
    page,
  }) => {
    await stubPlatform(page);
    await page.setViewportSize({ width: 375, height: 900 });
    let reads = 0;
    await page.route(list.pattern, (route) => {
      if (route.request().resourceType() === "document") return route.fallback();
      if (
        list.name !== "Catalog" ||
        new URL(route.request().url()).searchParams.get("limit") === "100"
      )
        reads += 1;
      return route.fulfill({ json: { [list.key]: [], total: 0, truncated: false, limit: 24 } });
    });
    try {
      await page.goto(list.url);
      await expect(page.getByText(list.empty, { exact: false })).toBeVisible();
      await page.locator('a[href="/policy"]').first().click();
      await expect(page.getByRole("heading", { name: "資料保存政策", exact: true })).toBeVisible();
      await setOffline(page, true);
      await page.goBack();
      const scope = page.locator(list.scope);
      const waiting = scope.getByRole("status").filter({ hasText: `等待連線以讀取${list.what}` });
      await expect(waiting).toBeVisible();
      await expect(waiting.locator(".loading-skeleton")).toHaveCount(0);
      await expect(page.getByText(list.empty, { exact: false })).toHaveCount(0);
      if (list.refresh) {
        const refresh = scope.getByRole("button", { name: "等待連線…", exact: true });
        await expect(refresh).toBeDisabled();
        await refresh.evaluate((element) => (element as HTMLButtonElement).click());
      }
      expect(reads).toBe(1);
      await verifyLayout(page, "cached-paused");
      await setOffline(page, false);
      await expect(scope.getByRole("status").filter({ hasText: list.empty })).toBeVisible();
      await expect(waiting).toHaveCount(0);
      expect(reads).toBe(2);
      await verifyLayout(page, "cached-confirmed");
    } finally {
      await setOffline(page, false);
    }
  });

  test(`${list.name} resumes an initially missing read after an offline retry without claiming emptiness`, async ({
    page,
  }) => {
    await stubPlatform(page);
    await page.setViewportSize({ width: 375, height: 900 });
    let reads = 0;
    await page.route(list.pattern, (route) => {
      if (route.request().resourceType() === "document") return route.fallback();
      const countRead =
        list.name !== "Catalog" ||
        new URL(route.request().url()).searchParams.get("limit") === "100";
      if (countRead) reads += 1;
      if (countRead && reads === 1)
        return route.fulfill({ status: 503, json: { error: "service unavailable" } });
      return route.fulfill({ json: { [list.key]: [], total: 0, truncated: false, limit: 24 } });
    });
    try {
      await page.goto(list.url);
      const scope = page.locator(list.scope);
      await expect(
        scope.getByRole("alert").filter({ hasText: `暫時無法讀取${list.what}` }),
      ).toBeVisible();
      await setOffline(page, true);
      await scope.getByRole("button", { name: "再試一次", exact: true }).focus();
      await page.keyboard.press("Enter");
      const waiting = scope.getByRole("status").filter({ hasText: `等待連線以讀取${list.what}` });
      await expect(waiting).toBeVisible();
      await expect(waiting.locator(".loading-skeleton")).toHaveCount(0);
      await expect(page.locator(`#${list.heading}`)).toBeFocused();
      await expect(page.getByText(list.empty, { exact: false })).toHaveCount(0);
      expect(reads).toBe(1);
      await verifyLayout(page, "initial-paused");
      await setOffline(page, false);
      await expect(scope.getByRole("status").filter({ hasText: list.empty })).toBeVisible();
      await expect(scope.getByRole("alert")).toHaveCount(0);
      expect(reads).toBe(2);
      await verifyLayout(page, "initial-confirmed");
    } finally {
      await setOffline(page, false);
    }
  });
}

test("a filtered Catalog confirms matching emptiness without declaring the deployment empty", async ({
  page,
}) => {
  await stubPlatform(page);
  await page.setViewportSize({ width: 375, height: 900 });
  let reads = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/skills/catalog?*", async (route) => {
    if (new URL(route.request().url()).searchParams.get("limit") === "100") {
      reads += 1;
      if (reads === 2) await gate;
    }
    return route.fulfill({ json: { results: [], total: 0, limit: 100, truncated: false } });
  });
  try {
    await page.goto("/?category=documents");
    const empty = page.getByRole("status").filter({ hasText: "沒有小工具符合目前的篩選條件" });
    await expect(empty).toBeVisible();
    await page.locator('a[href="/policy"]').first().click();
    await expect(page.getByRole("heading", { name: "資料保存政策", exact: true })).toBeVisible();
    await page.goBack();
    await expect.poll(() => reads).toBe(2);
    await expect(empty).toHaveCount(0);
    await expect(page.getByRole("status").filter({ hasText: "載入目錄中" })).toBeVisible();
    await expect(page.getByText("目錄裡還沒有任何東西", { exact: false })).toHaveCount(0);
    release();
    await expect(empty).toBeVisible();
    expect(new URL(page.url()).searchParams.get("category")).toBe("documents");
    expect(reads).toBe(2);
    await verifyLayout(page, "filtered-confirmed");
  } finally {
    release();
  }
});

test("a selected publication is not declared missing while its empty snapshot is being confirmed", async ({
  page,
}) => {
  await stubPlatform(page);
  await page.setViewportSize({ width: 375, height: 900 });
  let reads = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/me/publications", async (route) => {
    reads += 1;
    if (reads === 1) return route.fulfill({ json: { publications: [] } });
    await gate;
    return route.fulfill({ json: OWN_PUBLICATIONS });
  });
  try {
    await page.goto(`/workspace/downloads?publication=${PUBLISHER}%2F${PUBLICATION}`);
    const missing = page
      .getByRole("status")
      .filter({ hasText: "這個工作區目前找不到這筆小工具發佈" });
    await expect(missing).toBeVisible();
    await page.locator('a[href="/policy"]').first().click();
    await expect(page.getByRole("heading", { name: "資料保存政策", exact: true })).toBeVisible();
    await page.goBack();
    await expect.poll(() => reads).toBe(2);
    await expect(missing).toHaveCount(0);
    await expect(
      page.getByRole("status").filter({ hasText: "載入小工具發佈清單中" }),
    ).toBeVisible();
    release();
    await expect(page.locator('#skill-publications [aria-current="location"]')).toBeFocused();
    await expect(missing).toHaveCount(0);
    expect(new URL(page.url()).searchParams.get("publication")).toBe(`${PUBLISHER}/${PUBLICATION}`);
    expect(reads).toBe(2);
    await verifyLayout(page, "selected-confirmed");
  } finally {
    release();
  }
});

for (const uppercaseResponse of [false, true]) {
  test(`artifact UUID ${uppercaseResponse ? "response" : "link"} case continues to the same delivery and deletion`, async ({
    page,
  }, info) => {
    await stubPlatform(page);
    await page.setViewportSize({ width: 375, height: 900 });
    const id = "cd34ef56-ab12-4789-8abc-0123456789cd";
    const saved = uppercaseResponse ? id.toUpperCase() : id;
    const linked = uppercaseResponse ? id : id.toUpperCase();
    let deleted = false;
    const writes: string[] = [];
    page.on("request", (request) => {
      if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) writes.push(request.url());
    });
    await page.route("**/downloads", (route) => {
      if (route.request().resourceType() === "document") return route.fallback();
      return route.fulfill({
        json: { downloads: deleted ? [] : [{ ...ARTIFACT_ROW, artifact_id: saved }] },
      });
    });
    await page.route(`**/downloads/${saved}`, (route) => {
      expect(route.request().method()).toBe("DELETE");
      deleted = true;
      return route.fulfill({ status: 204 });
    });
    await page.goto(`/workspace/downloads?artifact=${linked}`);
    const section = page.locator("#delivery-history");
    const current = section.locator('li[aria-current="location"]');
    await expect(current).toContainText(ARTIFACT_ROW.file_name);
    await expect(current).toBeFocused();
    await expect(current).toHaveAttribute("id", `download-${id}`);
    await expect(section).not.toContainText("這個工作區目前找不到這筆交付紀錄");
    expect(new URL(page.url()).searchParams.get("artifact")).toBe(linked);
    expect(writes).toEqual([]);
    await page.screenshot({ path: info.outputPath("delivery-identity-selected-phone.png") });
    await section.getByRole("button", { name: "刪除", exact: true }).click();
    await section.getByRole("button", { name: "確認刪除", exact: true }).click();
    const result = page.locator("#delivery-history-heading-delete-result");
    await expect(result).toContainText(`已刪除「${ARTIFACT_ROW.file_name}」`);
    await expect(result).toBeFocused();
    await expect
      .poll(() =>
        result.evaluate((element) => {
          const bounds = element.getBoundingClientRect();
          const header = document.querySelector(".app-header")!.getBoundingClientRect().bottom;
          return bounds.top >= header && bounds.bottom <= innerHeight;
        }),
      )
      .toBe(true);
    await expect(section).not.toContainText("這個工作區目前找不到這筆交付紀錄");
    await expect(section.locator(".download-item")).toHaveCount(0);
    expect(writes).toHaveLength(1);
    expect(new URL(writes[0]).pathname).toBe(`/downloads/${saved}`);
    expect(
      (await new AxeBuilder({ page }).include("#delivery-history").analyze()).violations,
    ).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: info.outputPath("delivery-identity-deleted-phone.png") });
  });
}

for (const status of [204, 503, 403]) {
  test(`download deletion reply ${status} preserves its target and separates the receipt from a failed reread`, async ({
    page,
  }, testInfo) => {
    await stubPlatform(page);
    await page.setViewportSize({ width: 375, height: 900 });
    let reads = 0;
    let deleted = false;
    let readFails = false;
    let finish!: () => void;
    const held = new Promise<void>((resolve) => (finish = resolve));
    const writes: string[] = [];
    page.on("request", (request) => {
      if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) writes.push(request.url());
    });
    await page.route("**/downloads", (route) => {
      if (route.request().resourceType() === "document") return route.fallback();
      reads += 1;
      return readFails
        ? route.fulfill({ status: 503, json: { error: "unavailable" } })
        : route.fulfill({ json: { downloads: deleted ? [] : [ARTIFACT_ROW] } });
    });
    await page.route(`**/downloads/${ARTIFACT}`, async (route) => {
      expect(route.request().method()).toBe("DELETE");
      await held;
      deleted = status !== 403;
      readFails = status === 503;
      return status === 204
        ? route.fulfill({ status })
        : route.fulfill({ status, json: { error: "unavailable" } });
    });
    await page.goto(`/workspace/downloads?artifact=${ARTIFACT}`);
    const section = page.locator("#delivery-history");
    await section.getByRole("button", { name: "刪除", exact: true }).click();
    await expect(section.locator(".confirm-scope")).toContainText(ARTIFACT_ROW.file_name);
    await expect(section.locator(".confirm-scope")).toContainText("已取走的副本不會因此刪除");
    const confirm = section.getByRole("button", { name: "確認刪除", exact: true });
    await expect(confirm).toBeFocused();
    expect(writes).toEqual([]);
    await page.screenshot({
      path: testInfo.outputPath(`download-delete-${status}-confirm-phone.png`),
    });
    await confirm.click();
    try {
      await expect(section.getByRole("button", { name: "送出中…", exact: true })).toBeDisabled();
      expect(writes).toHaveLength(1);
    } finally {
      finish();
    }
    const result = page.locator("#delivery-history-heading-delete-result");
    await expect(result).toContainText(
      status === 204
        ? `已刪除「${ARTIFACT_ROW.file_name}」的下載檔案`
        : status === 503
          ? "沒有收到可確認的刪除回應"
          : "沒有刪成，可以再按一次。",
    );
    await expect(result).toBeFocused();
    await expect
      .poll(() =>
        result.evaluate((element) => {
          const bounds = element.getBoundingClientRect();
          const header = document.querySelector(".app-header")!.getBoundingClientRect().bottom;
          return bounds.top >= header && bounds.bottom <= innerHeight;
        }),
      )
      .toBe(true);
    expect(reads).toBe(status === 403 ? 1 : 2);
    expect(writes).toHaveLength(1);
    expect(new URL(writes[0]).pathname).toBe(`/downloads/${ARTIFACT}`);
    if (status === 204) {
      await expect(section).not.toContainText("這個工作區目前找不到這筆交付紀錄");
      await expect(section.locator(".download-item")).toHaveCount(0);
    } else if (status === 503) {
      await expect(section).toContainText("暫時無法讀取下載紀錄");
      await expect(section).not.toContainText("目前沒有可顯示的套件");
      await expect(section.locator(".download-item")).toHaveCount(0);
      readFails = false;
      await section.getByRole("button", { name: "再試一次", exact: true }).click();
      await expect(section).toContainText("目前沒有可顯示的套件");
      await expect(page.locator("#delivery-history-heading")).toBeFocused();
      expect(reads).toBe(3);
      expect(writes).toHaveLength(1);
    } else {
      await expect(section.locator(".download-item")).toHaveCount(1);
    }
    expect(
      (await new AxeBuilder({ page }).include("#delivery-history").analyze()).violations,
    ).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({
      path: testInfo.outputPath(`download-delete-${status}-result-phone.png`),
    });
  });
}

test("deleting the last visible package does not claim that no packaging ever occurred", async ({
  page,
}) => {
  await stubPlatform(page);
  await page.setViewportSize({ width: 375, height: 900 });
  let deletes = 0;
  let reads = 0;
  await page.route("**/downloads", (route) => {
    if (route.request().resourceType() === "document") return route.fallback();
    reads += 1;
    return route.fulfill({ json: { downloads: deletes ? [] : [ARTIFACT_ROW] } });
  });
  await page.route(`**/downloads/${ARTIFACT}`, (route) => {
    expect(route.request().method()).toBe("DELETE");
    deletes += 1;
    return route.fulfill({ status: 204 });
  });
  await page.goto("/workspace/downloads");
  const scope = page.locator("#delivery-history");
  await expect(scope.locator(".download-list > li")).toHaveCount(1);
  await scope.getByRole("button", { name: "刪除", exact: true }).click();
  await expect(scope.getByRole("button", { name: "確認刪除", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(scope.getByRole("status").filter({ hasText: "已刪除" })).toBeVisible();
  await expect(scope).not.toContainText("還沒有打包過");
  await expect(scope.getByRole("status").filter({ hasText: "目前沒有可顯示的套件" })).toBeVisible();
  expect(deletes).toBe(1);
  expect(reads).toBe(2);
  await verifyLayout(page, "deleted-last-package");
});

test("a selected package is not declared missing during an empty snapshot reread", async ({
  page,
}) => {
  await stubPlatform(page);
  await page.setViewportSize({ width: 375, height: 900 });
  let reads = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/downloads", async (route) => {
    if (route.request().resourceType() === "document") return route.fallback();
    reads += 1;
    if (reads === 1) return route.fulfill({ json: { downloads: [] } });
    await gate;
    return route.fulfill({ json: { downloads: [ARTIFACT_ROW] } });
  });
  const scope = page.locator("#delivery-history");
  const missing = scope.getByRole("status").filter({ hasText: "目前找不到這筆交付紀錄" });
  try {
    await page.goto(`/workspace/downloads?artifact=${ARTIFACT}`);
    await expect(missing).toBeVisible();
    await page.locator('a[href="/policy"]').first().click();
    await expect(page.getByRole("heading", { name: "資料保存政策", exact: true })).toBeVisible();
    await page.goBack();
    await expect.poll(() => reads).toBe(2);
    await expect(missing).toHaveCount(0);
    await expect(scope.getByRole("status").filter({ hasText: "載入下載紀錄中" })).toBeVisible();
    release();
    await expect(scope.locator('[aria-current="location"]')).toBeFocused();
    await expect(missing).toHaveCount(0);
    expect(new URL(page.url()).searchParams.get("artifact")).toBe(ARTIFACT);
    expect(reads).toBe(2);
    await verifyLayout(page, "package-confirmed");
  } finally {
    release();
  }
});

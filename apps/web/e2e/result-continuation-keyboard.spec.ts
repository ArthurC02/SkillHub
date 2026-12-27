import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page, type Route } from "@playwright/test";
import {
  ARTIFACT,
  ARTIFACT_ROW,
  OTHER_RUN,
  PUBLICATION,
  PUBLISHER,
  RUN,
  SKILL,
  SKILL_B,
  TEST_CASE,
  VERSION,
  platformResponse,
} from "../src/testing/fixtures/platform";
import { STATIC_KINDS, serveStatic, stubPlatform } from "./stub";

const SKILL_PATH = `/skills/${SKILL}`;
const VERSION_PATH = `${SKILL_PATH}/versions/${VERSION}`;
const COMPARE_PATH = `/compare?ids=${SKILL},${SKILL_B}`;
const RUN_COMPARE_PATH = `/runs/${RUN}/compare?against=${OTHER_RUN}`;
const SOURCE_URL = "https://github.com/example/pdf";
const PLUGIN_URL = "https://github.com/example/desk-tools";
const ARTIFACT_PATH = `/workspace/downloads?artifact=${ARTIFACT}`;
const PUBLICATION_PATH = `/workspace/downloads?publication=${PUBLISHER}%2F${PUBLICATION}`;
type Destination = { link: Locator; path: string; heading: string };

async function fixtureRoute(route: Route) {
  const request = route.request();
  const url = new URL(request.url());
  if ([SOURCE_URL, PLUGIN_URL].includes(request.url()))
    return route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><h1>Source repository fixture</h1>",
    });
  if (STATIC_KINDS.has(request.resourceType())) return serveStatic(route);
  const response = platformResponse(request.url());
  const runId = url.pathname.match(/\/runs\/([a-f0-9-]+)(?:\/trace)?$/)?.[1];
  const body = runId ? { ...(response.body as object), run_id: runId } : response.body;
  return route.fulfill({ status: response.status, json: body });
}

async function setup(page: Page, width: number) {
  const writes: string[] = [];
  const errors: string[] = [];
  page.context().on("request", (request) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) writes.push(request.url());
  });
  page.on("pageerror", (error) => errors.push(String(error)));
  page
    .context()
    .on("page", (child) => child.on("pageerror", (error) => errors.push(String(error))));
  await stubPlatform(page);
  await page.context().route("**/*", fixtureRoute);
  await page.route(/^https:\/\/github\.com\/example\/(pdf|desk-tools)$/, fixtureRoute);
  await page.route(/\/runs\/[a-f0-9-]+(?:\/trace(?:\?.*)?)?$/, (route) =>
    route.request().isNavigationRequest() ? route.fallback() : fixtureRoute(route),
  );
  await page.setViewportSize({ width, height: 900 });
  return () => {
    expect(writes).toEqual([]);
    expect(errors).toEqual([]);
  };
}

async function overrideRead(page: Page, endpoint: string, body: unknown) {
  await page.route(
    (url) => url.pathname.endsWith(endpoint),
    (route) =>
      route.request().isNavigationRequest() ? route.fallback() : route.fulfill({ json: body }),
  );
}

async function tabTo(page: Page, link: Locator, key = "Tab") {
  for (let step = 0; step < 120; step += 1) {
    if (await link.evaluate((element) => element === document.activeElement)) break;
    await page.keyboard.press(key);
  }
  await expect(link).toBeFocused();
  await expect
    .poll(() =>
      link.evaluate((element) => {
        const header = Math.max(
          0,
          document.querySelector(".app-header")!.getBoundingClientRect().bottom,
        );
        return Array.from(element.getClientRects())
          .filter((rect) => rect.width > 0 && rect.height > 0)
          .filter((rect) => {
            const uncovered = [rect.left + 1, rect.left + rect.width / 2, rect.right - 1].every(
              (x) => {
                const hit = document.elementFromPoint(x, rect.top + rect.height / 2);
                return hit !== null && (element.contains(hit) || hit === element.parentElement);
              },
            );
            return (
              rect.top < header ||
              rect.left < 0 ||
              rect.bottom > innerHeight ||
              rect.right > innerWidth ||
              !uncovered
            );
          })
          .map((rect) => ({
            label: element.textContent,
            top: rect.top,
            left: rect.left,
            bottom: rect.bottom,
            right: rect.right,
          }));
      }),
    )
    .toEqual([]);
}

async function walk(page: Page, links: Locator[]) {
  await page.getByRole("main").focus();
  for (const link of links) await tabTo(page, link);
  for (const link of [...links].reverse()) await tabTo(page, link, "Shift+Tab");
}

async function contentFocus(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => document.querySelector("main")?.contains(document.activeElement)),
    )
    .toBe(true);
}

async function followAndBack(page: Page, source: string, destination: Destination) {
  await page.getByRole("main").focus();
  await tabTo(page, destination.link);
  await expect(destination.link).toHaveAttribute("href", destination.path);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(`http://127.0.0.1:4173${destination.path}`);
  await expect(
    page.getByRole("heading", { level: 1, name: destination.heading, exact: true }),
  ).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(`http://127.0.0.1:4173${source}`);
  await contentFocus(page);
}

async function openRun(page: Page, link: Locator, id: string) {
  await tabTo(page, link);
  const opened = page.waitForEvent("popup");
  await page.keyboard.press("Enter");
  const child = await opened;
  try {
    await expect(child).toHaveURL(`http://127.0.0.1:4173/runs/${id}`);
    await expect(
      child.getByRole("heading", { level: 1, name: "試跑結果", exact: true }),
    ).toBeVisible();
    await expect(child.locator(".run-identity")).toContainText(id);
    expect(await child.evaluate(() => window.opener)).toBeNull();
  } finally {
    await child.close();
  }
  await expect(link).toBeFocused();
}

function catalogTargets(page: Page): Destination[] {
  const main = page.getByRole("main");
  return [
    {
      link: main.locator(`th a[href="/skills/${SKILL}"]`),
      path: SKILL_PATH,
      heading: "PDF Summariser",
    },
    {
      link: main.locator(`th a[href="/skills/${SKILL_B}"]`),
      path: `/skills/${SKILL_B}`,
      heading: "PDF Summariser",
    },
    {
      link: main.getByRole("link", { name: "回到首頁的目錄", exact: true }),
      path: "/",
      heading: "探索能直接採用的 Agent 小工具",
    },
  ];
}

function publishingTargets(page: Page, artifactFirst: boolean): Destination[] {
  const main = page.getByRole("main");
  const rows = main.locator("#delivery-history .download-list > li");
  const [library, publicAddress, publicVersion, ...downloadLinks] = [
    {
      link: main.getByRole("link", { name: "選擇要發佈的小工具", exact: true }),
      path: "/library",
      heading: "資產庫",
    },
    {
      link: main.getByRole("link", { name: `/p/${PUBLISHER}/${PUBLICATION}`, exact: true }),
      path: `/p/${PUBLISHER}/${PUBLICATION}`,
      heading: "PDF Summariser",
    },
    {
      link: main.locator("#skill-publications").getByRole("link", { name: "v2", exact: true }),
      path: VERSION_PATH,
      heading: "PDF Summariser v2",
    },
    {
      link: rows.nth(0).getByRole("link", { name: "來源版本", exact: true }),
      path: VERSION_PATH,
      heading: "PDF Summariser v2",
    },
    {
      link: rows.nth(1).getByRole("link", { name: "重新打包這個版本", exact: true }),
      path: `${SKILL_PATH}/package?version=${VERSION}`,
      heading: "小工具套件",
    },
    {
      link: rows.nth(1).getByRole("link", { name: "來源版本", exact: true }),
      path: VERSION_PATH,
      heading: "PDF Summariser v2",
    },
  ];
  return artifactFirst
    ? [library, ...downloadLinks, publicAddress, publicVersion]
    : [library, publicAddress, publicVersion, ...downloadLinks];
}

for (const width of [375, 1280]) {
  test(`catalog comparison continues to each candidate and its source by keyboard at ${width}px`, async ({
    page,
  }) => {
    const finish = await setup(page, width);
    await page.goto(COMPARE_PATH);
    await expect(
      page.getByRole("heading", { level: 2, name: "逐項比較", exact: true }),
    ).toBeVisible();
    const targets = catalogTargets(page);
    const sources = page.getByRole("main").getByRole("link", { name: SOURCE_URL, exact: true });
    await expect(sources).toHaveCount(2);
    await walk(page, [
      targets[0].link,
      targets[1].link,
      sources.nth(0),
      sources.nth(1),
      targets[2].link,
    ]);
    for (const target of targets) await followAndBack(page, COMPARE_PATH, target);
    for (const index of [0, 1]) {
      await tabTo(page, sources.nth(index));
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(SOURCE_URL);
      await expect(
        page.getByRole("heading", { name: "Source repository fixture", exact: true }),
      ).toBeVisible();
      await page.goBack();
      await expect(page).toHaveURL(`http://127.0.0.1:4173${COMPARE_PATH}`);
      await expect(page.getByRole("heading", { name: "逐項比較", exact: true })).toBeVisible();
      await contentFocus(page);
    }
    await page.screenshot({ path: test.info().outputPath("catalog-source-keyboard.png") });
    finish();
  });

  test(`shared source links remain keyboard reachable in skill and plugin details at ${width}px`, async ({
    page,
  }) => {
    const finish = await setup(page, width);
    const detail = platformResponse(`/api/skills/${SKILL}`).body as { source: object };
    await overrideRead(page, `/api/skills/${SKILL}`, {
      ...detail,
      source: {
        ...detail.source,
        plugin: {
          name: "desk-tools",
          version: "1.4.0",
          repository: PLUGIN_URL,
          note: "Repository fixture",
        },
      },
    });
    await page.goto(SKILL_PATH);
    const main = page.getByRole("main");
    const links = [SOURCE_URL, PLUGIN_URL].map((name) =>
      main.getByRole("link", { name, exact: true }),
    );
    for (const link of links) await expect(link).toBeVisible();
    await walk(page, links);
    for (const [index, link] of links.entries()) {
      await tabTo(page, link);
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(index === 0 ? SOURCE_URL : PLUGIN_URL);
      await page.goBack();
      await expect(page).toHaveURL(`http://127.0.0.1:4173${SKILL_PATH}`);
      await expect(
        main.getByRole("heading", { level: 1, name: "PDF Summariser", exact: true }),
      ).toBeVisible();
      await contentFocus(page);
    }
    finish();
  });

  test(`run comparison opens exact records versions and rerun context by keyboard at ${width}px`, async ({
    page,
  }) => {
    const finish = await setup(page, width);
    await page.goto(RUN_COMPARE_PATH);
    const main = page.getByRole("main");
    await expect(
      main.getByRole("heading", { name: "任務判定與執行狀態", exact: true }),
    ).toBeVisible();
    const table = main.getByRole("region", { name: "試跑狀態比較表，可左右捲動", exact: true });
    const targets: Destination[] = [
      {
        link: table.getByRole("link", { name: "這一邊 試跑紀錄", exact: true }),
        path: `/runs/${RUN}`,
        heading: "試跑結果",
      },
      {
        link: table.getByRole("link", { name: "另一邊 試跑紀錄", exact: true }),
        path: `/runs/${OTHER_RUN}`,
        heading: "試跑結果",
      },
      ...[0, 1].map((index) => ({
        link: table.getByRole("link", { name: "查看這個版本", exact: true }).nth(index),
        path: VERSION_PATH,
        heading: "PDF Summariser v2",
      })),
      {
        link: table.getByRole("link", { name: "以相同的測試題與版本重新試跑", exact: true }),
        path: `${SKILL_PATH}/test-cases/${TEST_CASE}/runs/new?version=${VERSION}`,
        heading: "執行前權限確認",
      },
    ];
    const separate = main.getByRole("link", { name: "另開比較基準的試跑結果", exact: true });
    await expect(targets[4].link).toHaveCount(1);
    await walk(page, [separate, ...targets.map((target) => target.link)]);
    await openRun(page, separate, RUN);
    for (const target of targets) await followAndBack(page, RUN_COMPARE_PATH, target);
    await page.screenshot({ path: test.info().outputPath("comparison-rerun-keyboard.png") });
    finish();
  });

  test(`comparison candidates keep their version and separate result reachable at ${width}px`, async ({
    page,
  }) => {
    const finish = await setup(page, width);
    await page.goto(`/runs/${RUN}/compare`);
    const main = page.getByRole("main");
    const pick = main.getByRole("button", { name: new RegExp(`與這一次比較.*${OTHER_RUN}`) });
    await tabTo(page, pick);
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(`http://127.0.0.1:4173${RUN_COMPARE_PATH}`);
    await expect(
      main.getByRole("heading", { name: "任務判定與執行狀態", exact: true }),
    ).toBeVisible();
    const summary = main.locator("summary").filter({ hasText: "換一個要比較的試跑紀錄" });
    await tabTo(page, summary);
    await page.keyboard.press("Enter");
    const disclosure = summary.locator("..");
    const version = disclosure.getByRole("link", { name: "v2", exact: true });
    const result = disclosure.getByRole("link", { name: new RegExp(`另開試跑結果.*${OTHER_RUN}`) });
    await tabTo(page, version);
    await followAndBack(page, RUN_COMPARE_PATH, {
      link: version,
      path: VERSION_PATH,
      heading: "PDF Summariser v2",
    });
    if (!(await disclosure.evaluate((element) => (element as HTMLDetailsElement).open))) {
      await tabTo(page, summary);
      await page.keyboard.press("Enter");
    }
    await openRun(page, result, OTHER_RUN);
    finish();
  });

  for (const source of [ARTIFACT_PATH, PUBLICATION_PATH]) {
    test(`publishing continuation ${source.includes("artifact") ? "artifact" : "publication"} preserves its source paths at ${width}px`, async ({
      page,
    }) => {
      const finish = await setup(page, width);
      await page.goto(source);
      const targets = publishingTargets(page, source === ARTIFACT_PATH);
      for (const target of targets) await expect(target.link).toHaveAttribute("href", target.path);
      await walk(
        page,
        targets.map((target) => target.link),
      );
      for (const target of targets) await followAndBack(page, source, target);
      finish();
    });
  }

  test(`delivery download transfers the selected artifact by keyboard at ${width}px`, async ({
    page,
  }) => {
    const finish = await setup(page, width);
    const bytes = Buffer.from("UEsFBgAAAAAAAAAAAAAAAAAAAAAAAA==", "base64");
    const requests: string[] = [];
    const failedReads: Array<{ path: string; error: string | undefined }> = [];
    let metadataReads = 0;
    let releaseFile = () => {};
    const fileRequested = new Promise<void>((resolve) => {
      releaseFile = resolve;
    });
    page.on("requestfailed", (request) =>
      failedReads.push({
        path: new URL(request.url()).pathname,
        error: request.failure()?.errorText,
      }),
    );
    const server = createServer((request, response) => {
      requests.push(request.url!);
      releaseFile();
      response
        .writeHead(200, {
          "Content-Type": "application/zip",
          "Content-Disposition": `attachment; filename="${ARTIFACT_ROW.file_name}"`,
          "Content-Length": bytes.length,
        })
        .end(bytes);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const address = server.address();
      expect(address).not.toBeNull();
      if (address === null || typeof address === "string")
        throw new Error("Expected a local download port");
      await page.route(
        (url) => url.pathname.endsWith("/downloads"),
        async (route) => {
          if (route.request().isNavigationRequest()) return route.fallback();
          metadataReads += 1;
          if (metadataReads > 1) await fileRequested;
          return route.fulfill({
            json: {
              downloads: [
                { ...ARTIFACT_ROW, size_bytes: bytes.length, download_count: requests.length + 1 },
              ],
            },
          });
        },
      );
      await page.route(`**/downloads/${ARTIFACT}/content`, (route) =>
        route.continue({ url: `http://127.0.0.1:${address.port}/downloads/${ARTIFACT}/content` }),
      );
      await page.goto(ARTIFACT_PATH);
      const link = page.getByRole("main").getByRole("link", { name: "下載", exact: true });
      await page.getByRole("main").focus();
      await tabTo(page, link);
      const received = page.waitForEvent("download");
      await page.keyboard.press("Enter");
      const download = await received;
      expect(download.suggestedFilename()).toBe(ARTIFACT_ROW.file_name);
      expect(await download.failure()).toBeNull();
      await download.saveAs(test.info().outputPath("received-package.zip"));
      expect(await readFile(test.info().outputPath("received-package.zip"))).toEqual(bytes);
      expect(requests).toEqual([`/downloads/${ARTIFACT}/content`]);
      await expect(page).toHaveURL(`http://127.0.0.1:4173${ARTIFACT_PATH}`);
      await expect(link).toBeFocused();
      expect(metadataReads).toBe(1);
      const refresh = page
        .locator("#delivery-history")
        .getByRole("button", { name: "重新整理", exact: true });
      await expect(refresh).toBeVisible();
      await tabTo(page, refresh, "Shift+Tab");
      await page.keyboard.press("Enter");
      await expect(
        page.locator("#delivery-history summary").filter({ hasText: "誰下載過、什麼時候（2）" }),
      ).toBeVisible();
      expect(metadataReads).toBe(2);
      expect(failedReads.filter((request) => request.path === "/downloads")).toEqual([]);
      finish();
    } finally {
      releaseFile();
      await test.info().attach("download-reads.json", {
        body: JSON.stringify({ metadataReads, failedReads, requests }),
        contentType: "application/json",
      });
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });

  test(`publishing stage navigation exposes each destination below the header at ${width}px`, async ({
    page,
  }) => {
    const finish = await setup(page, width);
    await page.goto("/workspace/downloads");
    const nav = page.getByRole("navigation", { name: "發佈工作區導覽", exact: true });
    const ids = ["skill-publications", "bundle-workspace", "delivery-history"];
    const links = ids.map((id) => nav.locator(`a[href="#${id}"]`));
    await walk(page, links);
    for (const [index, id] of ids.entries()) {
      await page.getByRole("main").focus();
      await tabTo(page, links[index]);
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(`http://127.0.0.1:4173/workspace/downloads#${id}`);
      const section = page.locator(`#${id}`);
      const heading = section.getByRole("heading", { level: 2 }).first();
      await expect(heading).toBeInViewport({ ratio: 1 });
      const bounds = await heading.evaluate((element) => ({
        top: element.getBoundingClientRect().top,
        header: document.querySelector(".app-header")!.getBoundingClientRect().bottom,
      }));
      expect(bounds.top).toBeGreaterThanOrEqual(bounds.header);
      await page.keyboard.press("Tab");
      await expect(section.locator(":focus")).toHaveCount(1);
    }
    await page.screenshot({ path: test.info().outputPath("publishing-stage-keyboard.png") });
    finish();
  });

  for (const recovery of ["conflict", "missing-publication", "missing-artifact"] as const) {
    test(`publishing ${recovery} returns to the complete list with keyboard focus at ${width}px`, async ({
      page,
    }) => {
      const finish = await setup(page, width);
      const source =
        recovery === "conflict"
          ? `${ARTIFACT_PATH}&publication=${PUBLISHER}%2F${PUBLICATION}`
          : recovery === "missing-publication"
            ? "/workspace/downloads?publication=missing%2Fpublication"
            : "/workspace/downloads?artifact=aaaaaaaa-1111-4111-8111-111111111111";
      await page.goto(source);
      const main = page.getByRole("main");
      const reset = main.getByRole("link", { name: "顯示完整清單", exact: true });
      await expect(reset).toHaveCount(1);
      await main.focus();
      await tabTo(page, reset);
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL("http://127.0.0.1:4173/workspace/downloads");
      await expect(
        page.getByRole("navigation", { name: "發佈工作區導覽", exact: true }),
      ).toBeVisible();
      await contentFocus(page);
      finish();
    });
  }

  test(`empty publishing lists keep each version selection entry reachable at ${width}px`, async ({
    page,
  }) => {
    const finish = await setup(page, width);
    await overrideRead(page, "/me/publications", { publications: [] });
    await overrideRead(page, "/downloads", { downloads: [] });
    await page.goto("/workspace/downloads");
    const main = page.getByRole("main");
    const links = [
      main.getByRole("link", { name: "選擇要發佈的小工具", exact: true }),
      main.locator("#skill-publications").getByRole("link", { name: "資產庫", exact: true }),
      main.locator("#delivery-history").getByRole("link", { name: "資產庫", exact: true }),
    ];
    for (const link of links) await expect(link).toBeVisible();
    await walk(page, links);
    for (const link of links)
      await followAndBack(page, "/workspace/downloads", {
        link,
        path: "/library",
        heading: "資產庫",
      });
    finish();
  });

  test(`an unavailable delivery without a version only offers its known skill at ${width}px`, async ({
    page,
  }) => {
    const finish = await setup(page, width);
    await overrideRead(page, "/downloads", {
      downloads: [
        {
          ...ARTIFACT_ROW,
          skill_version_id: undefined,
          servable: false,
          serve_state: { value: "quarantined", label: "掃描中", note: "掃描完成前不提供下載。" },
        },
      ],
    });
    await page.goto(ARTIFACT_PATH);
    const main = page.getByRole("main");
    await expect(main.getByRole("link", { name: "下載", exact: true })).toHaveCount(0);
    await expect(main.getByRole("link", { name: "重新打包這個版本", exact: true })).toHaveCount(0);
    const link = main.getByRole("link", { name: "來源小工具", exact: true });
    await followAndBack(page, ARTIFACT_PATH, { link, path: SKILL_PATH, heading: "PDF Summariser" });
    finish();
  });
}

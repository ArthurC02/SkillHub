import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  OWN_BUNDLE,
  PLUGIN_DOWNLOAD_ARTIFACT,
  PUBLIC_BUNDLE_PUBLICATION,
  PUBLISHER,
  RUN,
  SKILL,
  SKILL_B,
  SKILL_VERSIONS,
  SUGGESTIONS,
  TEST_CASE,
  platformResponse,
  skillDetail,
} from "../src/testing/fixtures/platform";
import { STATIC_KINDS, serveStatic } from "./stub";

const NEW_VERSION = "99999999-1111-4111-8111-111111111111";
const NEW_PATH = `/skills/${SKILL}/versions/${NEW_VERSION}`;
const RERUN_PATH = `/skills/${SKILL}/test-cases/${TEST_CASE}/runs/new?version=${NEW_VERSION}&against=${RUN}`;
const SOURCE = `/runs/${RUN}`;
const BUNDLE_PATH = `/p/${PUBLISHER}/${OWN_BUNDLE.bundle}`;
const bundle = {
  ...OWN_BUNDLE,
  members: OWN_BUNDLE.members.map((member, index) => ({
    ...member,
    name: index ? "PDF Splitter" : "PDF Summariser",
    version_number: index ? 1 : 2,
  })),
};
const older = {
  ...bundle,
  version: "1.0.0",
  content_hash: "sha256:older",
  members: bundle.members.map((member, index) =>
    index
      ? member
      : { ...member, version_id: SKILL_VERSIONS.versions[1].version_id, version_number: 1 },
  ),
};

const FILE_BYTES = Buffer.from("UEsFBgAAAAAAAAAAAAAAAAAAAAAAAA==", "base64");
const FILE_NAME = "pdf-toolkit-1.0.0-plugin.zip";
const ARTIFACT_ID = PLUGIN_DOWNLOAD_ARTIFACT.artifact_id;
const CONTENT_PATH = `/downloads/${ARTIFACT_ID}/content`;
const exportedPlugin = {
  ...PLUGIN_DOWNLOAD_ARTIFACT,
  file_name: FILE_NAME,
  size_bytes: FILE_BYTES.length,
  plugin: {
    ...PLUGIN_DOWNLOAD_ARTIFACT.plugin,
    version: older.version,
    members: older.members.map((member) => ({
      skill_id: member.skill_id,
      skill_version_id: member.version_id,
      name: member.name,
      version_number: member.version_number,
    })),
  },
  version_state: { ...PLUGIN_DOWNLOAD_ARTIFACT.version_state, label: "Plugin pdf-toolkit 1.0.0" },
};

async function stubBundleExport(page: Page) {
  const transfers: string[] = [];
  const exported: string[] = [];
  let release = () => {};
  let received = () => {};
  let pending = Promise.resolve();
  const server = createServer((request, response) => {
    transfers.push(request.url!);
    response
      .writeHead(200, {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${FILE_NAME}"`,
        "Content-Length": FILE_BYTES.length,
      })
      .end(FILE_BYTES);
  });
  const close = async () => {
    release();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  };
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Expected a local download port");
    await page.route(`**${CONTENT_PATH}`, (route) =>
      route.continue({ url: `http://127.0.0.1:${address.port}${CONTENT_PATH}` }),
    );
    await page.route("**/downloads", (route) =>
      route.request().isNavigationRequest()
        ? route.fallback()
        : route.fulfill({ json: { downloads: exported.length ? [exportedPlugin] : [] } }),
    );
    await page.route(`**/me/bundles/${bundle.bundle}/export?**`, async (route) => {
      exported.push(new URL(route.request().url()).search);
      received();
      await pending;
      await route.fulfill({
        status: 201,
        json: {
          artifact_id: ARTIFACT_ID,
          file_name: FILE_NAME,
          size_bytes: FILE_BYTES.length,
          content_hash: "sha256:fixture",
          expires_at: PLUGIN_DOWNLOAD_ARTIFACT.expires_at,
          duplicate: exported.length > 1,
          content_url: CONTENT_PATH,
        },
      });
    });
    return {
      transfers,
      exported,
      hold: () => {
        const started = new Promise<void>((resolve) => (received = resolve));
        pending = new Promise<void>((resolve) => (release = resolve));
        return { started, release };
      },
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}

async function setup(page: Page, width: number) {
  const writes: Array<{ path: string; search: string; method: string; body: unknown }> = [];
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("request", (request) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) {
      const url = new URL(request.url());
      writes.push({
        path: url.pathname,
        search: url.search,
        method: request.method(),
        body: request.postData() ? request.postDataJSON() : null,
      });
    }
  });
  await page.route("**/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (STATIC_KINDS.has(request.resourceType())) return serveStatic(route);
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method()))
      return route.fulfill({ status: 405, json: { message: "unexpected fixture write" } });
    if (url.pathname === "/me/bundles")
      return route.fulfill({ json: { bundles: [bundle, older] } });
    if (url.pathname === "/me/bundles/overview")
      return route.fulfill({
        json: {
          bundles: [
            {
              bundle: bundle.bundle,
              latest_version: bundle,
              publication: {
                publisher: PUBLISHER,
                name: bundle.bundle,
                address: BUNDLE_PATH,
                status: "published",
                status_changed_at: bundle.created_at,
                latest_release: {
                  bundle_version: bundle.version,
                  content_hash: bundle.content_hash,
                  released_at: bundle.created_at,
                },
              },
            },
          ],
        },
      });
    if (url.pathname === `/publications/${PUBLISHER}/${bundle.bundle}`)
      return route.fulfill({ json: PUBLIC_BUNDLE_PUBLICATION });
    if (url.pathname === `/api/skills/${SKILL_B}`)
      return route.fulfill({ json: skillDetail(SKILL_B, "PDF Splitter") });
    if (url.pathname === `/skills/${SKILL_B}/versions`)
      return route.fulfill({
        json: {
          versions: [
            {
              version_id: bundle.members[1].version_id,
              version_number: 1,
              content_hash: bundle.members[1].content_hash,
              created_at: bundle.created_at,
            },
          ],
        },
      });
    const response = platformResponse(request.url());
    return route.fulfill({ status: response.status, json: response.body });
  });
  await page.setViewportSize({ width, height: 900 });
  return { writes, finish: () => expect(errors).toEqual([]) };
}

async function tabTo(page: Page, target: Locator, key = "Tab") {
  for (let step = 0; step < 120; step++) {
    if (await target.evaluate((element) => element === document.activeElement)) break;
    await page.keyboard.press(key);
  }
  await expect(target).toBeFocused();
  await expect
    .poll(() =>
      target.evaluate((element) => {
        const header = Math.max(
          0,
          document.querySelector(".app-header")!.getBoundingClientRect().bottom,
        );
        return Array.from(element.getClientRects())
          .filter((rect) => rect.width > 0 && rect.height > 0)
          .filter(
            (rect) =>
              rect.top < header ||
              rect.left < 0 ||
              rect.right > innerWidth ||
              rect.bottom > innerHeight ||
              [
                rect.left + Math.min(4, rect.width / 4),
                rect.left + rect.width / 2,
                rect.right - Math.min(4, rect.width / 4),
              ].some((x) => {
                const hit = document.elementFromPoint(x, rect.top + rect.height / 2);
                return !hit || (!element.contains(hit) && hit !== element.parentElement);
              }),
          )
          .map((rect) => ({
            text: element.textContent,
            top: rect.top,
            left: rect.left,
            right: rect.right,
            bottom: rect.bottom,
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

async function visibleRecord(selected: Locator) {
  await expect(selected).toBeFocused();
  const filename = selected.getByText(FILE_NAME, { exact: true });
  await expect(filename).toBeInViewport({ ratio: 1 });
  await expect
    .poll(() =>
      filename.evaluate(
        (element) =>
          element.getBoundingClientRect().top -
          document.querySelector(".app-header")!.getBoundingClientRect().bottom,
      ),
    )
    .toBeGreaterThanOrEqual(0);
}

async function follow(
  page: Page,
  source: string,
  { link, path, heading }: { link: Locator; path: string; heading: string },
) {
  await page.getByRole("main").focus();
  await tabTo(page, link);
  await expect(link).toHaveAttribute("href", path);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(`http://127.0.0.1:4173${path}`);
  await expect(page.getByRole("heading", { level: 1, name: heading, exact: true })).toBeVisible();
  if (path === RERUN_PATH)
    await expect(page.getByRole("combobox", { name: "小工具 Version", exact: true })).toHaveValue(
      NEW_VERSION,
    );
  await page.goBack();
  await expect(page).toHaveURL(`http://127.0.0.1:4173${source}`);
  await expect
    .poll(() =>
      page.evaluate(() => document.querySelector("main")?.contains(document.activeElement)),
    )
    .toBe(true);
}

for (const width of [375, 1280]) {
  for (const hasCase of [true, false]) {
    test(`an applied ${hasCase ? "rerun" : "version"} remains usable after Back and reload at ${width}px`, async ({
      page,
    }) => {
      const { writes, finish } = await setup(page, width);
      let applied = false;
      await page.route(`**/runs/${RUN}`, (route) =>
        route.request().isNavigationRequest()
          ? route.fallback()
          : route.fulfill({
              json: {
                ...(platformResponse(route.request().url()).body as object),
                test_case_id: hasCase ? TEST_CASE : undefined,
              },
            }),
      );
      await page.route(`**/skills/${SKILL}/versions`, (route) =>
        route.fulfill({
          json: {
            versions: [
              {
                version_id: NEW_VERSION,
                version_number: 3,
                content_hash: "sha256:created",
                created_at: "2026-11-03T00:00:00Z",
              },
              ...SKILL_VERSIONS.versions,
            ],
          },
        }),
      );
      await page.route(`**/runs/${RUN}/suggestions`, (route) =>
        route.fulfill({
          json: {
            ...SUGGESTIONS,
            suggestions: SUGGESTIONS.suggestions.map((item) =>
              applied ? { ...item, applied_skill_version_id: NEW_VERSION } : item,
            ),
          },
        }),
      );
      await page.route(`**/skills/${SKILL}/versions/from-suggestions`, (route) => {
        applied = true;
        return route.fulfill({
          status: 201,
          json: {
            skill_id: SKILL,
            version_id: NEW_VERSION,
            version_number: 3,
            content_hash: "sha256:created",
            duplicate: false,
            applied_suggestion_ids: ["s1"],
            rejected_suggestions: [],
          },
        });
      });
      await page.goto(SOURCE);
      const apply = page.getByRole("button", {
        name: "以已接受的 1 項建議建立新版本",
        exact: true,
      });
      await expect(apply).toBeEnabled();
      await page.getByRole("main").focus();
      await tabTo(page, apply);
      await page.keyboard.press("Enter");
      const localVersion = page.getByRole("link", { name: "開啟剛建立的版本", exact: true });
      const localRerun = page.getByRole("link", { name: "以新版本重跑這個測試題", exact: true });
      await expect(hasCase ? localRerun : localVersion).toBeFocused();
      await walk(page, hasCase ? [localRerun, localVersion] : [localVersion]);
      await expect(localVersion).toHaveAttribute("href", NEW_PATH);
      if (hasCase) await expect(localRerun).toHaveAttribute("href", RERUN_PATH);
      await follow(page, SOURCE, {
        link: localVersion,
        path: NEW_PATH,
        heading: "PDF Summariser v3",
      });
      const version = page.getByRole("link", { name: "開啟此建議套用後的版本", exact: true });
      const rerun = page.getByRole("link", { name: "以此版本重跑原測試題", exact: true });
      const links = hasCase ? [version, rerun] : [version];
      await expect(version).toBeVisible();
      await expect(localVersion).toHaveCount(0);
      await walk(page, links);
      await follow(page, SOURCE, { link: version, path: NEW_PATH, heading: "PDF Summariser v3" });
      if (hasCase)
        await follow(page, SOURCE, { link: rerun, path: RERUN_PATH, heading: "執行前權限確認" });
      else {
        await expect(rerun).toHaveCount(0);
        await expect(page.getByRole("main")).toContainText("目前無法確認原測試題");
      }
      await page.reload();
      await expect(version).toBeVisible();
      await walk(page, links);
      await expect(version).toHaveAttribute("href", NEW_PATH);
      if (hasCase) await expect(rerun).toHaveAttribute("href", RERUN_PATH);
      expect(writes).toEqual([
        {
          path: `/skills/${SKILL}/versions/from-suggestions`,
          search: "",
          method: "POST",
          body: { evaluation_id: "eval-2", suggestion_ids: ["s1"] },
        },
      ]);
      await page.screenshot({ path: test.info().outputPath("applied-return-keyboard.png") });
      finish();
    });
  }

  test(`version history opens each immutable version by keyboard at ${width}px`, async ({
    page,
  }) => {
    const { writes, finish } = await setup(page, width);
    const source = `/skills/${SKILL}`;
    await page.goto(source);
    const summary = page.getByText("每一版與它跟上一版的差異", { exact: true });
    const history = page.locator('section[aria-labelledby="version-history-heading"]');
    const links = [
      history.getByRole("link", { name: "v2", exact: true }),
      history.getByRole("link", { name: "v1", exact: true }),
    ];
    const open = async () => {
      await expect(summary).toBeVisible();
      if (
        !(await history
          .locator("details")
          .evaluate((element) => element instanceof HTMLDetailsElement && element.open))
      ) {
        await page.getByRole("main").focus();
        await tabTo(page, summary);
        await page.keyboard.press("Enter");
      }
    };
    await open();
    await walk(page, links);
    for (const [index, version] of SKILL_VERSIONS.versions.entries()) {
      await open();
      await follow(page, source, {
        link: links[index],
        path: `/skills/${SKILL}/versions/${version.version_id}`,
        heading: `PDF Summariser v${version.version_number}`,
      });
    }
    expect(writes).toEqual([]);
    finish();
  });

  test(`Bundle continues to its public page and pinned members by keyboard at ${width}px`, async ({
    page,
  }) => {
    const { writes, finish } = await setup(page, width);
    await page.goto("/workspace/downloads");
    const latest = page.locator(".bundle-version-item").first();
    const publication = page
      .locator(".bundle-publication")
      .getByRole("link", { name: BUNDLE_PATH, exact: true });
    const members = bundle.members.map((member) =>
      latest.getByRole("link", { name: `${member.name} v${member.version_number}`, exact: true }),
    );
    await expect(publication).toBeVisible();
    await walk(page, [publication, ...members]);
    await follow(page, "/workspace/downloads", {
      link: publication,
      path: BUNDLE_PATH,
      heading: bundle.bundle,
    });
    for (const [index, member] of bundle.members.entries())
      await follow(page, "/workspace/downloads", {
        link: members[index],
        path: `/skills/${member.skill_id}/versions/${member.version_id}`,
        heading: `${member.name} v${member.version_number}`,
      });
    expect(writes).toEqual([]);
    finish();
  });

  for (const leavesForm of [false, true]) {
    test(`an exported Bundle ${leavesForm ? "preserves header focus" : "reveals its download"} and exact receipt at ${width}px`, async ({
      page,
    }) => {
      const { writes, finish } = await setup(page, width);
      const fixture = await stubBundleExport(page);
      const { transfers, exported } = fixture;
      try {
        await page.goto("/workspace/downloads");
        const item = page.locator(".bundle-version-item").nth(1);
        const control = item.getByRole("button", { name: "匯出 v1.0.0 Plugin", exact: true });
        const download = item.getByRole("link", { name: `下載 ${FILE_NAME}`, exact: true });
        const receipt = item.getByRole("link", { name: "查看這次交付紀錄", exact: true });
        const search = page.getByRole("banner").getByRole("searchbox");
        for (const attempt of [0, 1]) {
          const { started, release } = fixture.hold();
          await expect(control).toBeEnabled();
          await page.getByRole("main").focus();
          await tabTo(page, control);
          await page.keyboard.press("Enter");
          await started;
          if (leavesForm) await search.fill("保留這段搜尋草稿");
          release();
          await expect(download).toBeVisible();
          await expect(control).toBeEnabled();
          if (leavesForm) {
            await expect(search).toBeFocused();
            await expect(search).toHaveValue("保留這段搜尋草稿");
          } else {
            await expect(download).toBeFocused();
            await expect(download).toBeInViewport({ ratio: 1 });
          }
          await walk(page, [download, receipt]);
          await expect(download).toHaveAttribute("href", CONTENT_PATH);
          const receivedFile = page.waitForEvent("download");
          await page.keyboard.press("Enter");
          const file = await receivedFile;
          expect(file.suggestedFilename()).toBe(FILE_NAME);
          expect(await file.failure()).toBeNull();
          const saved = test.info().outputPath(`received-plugin-${attempt}.zip`);
          await file.saveAs(saved);
          expect(await readFile(saved)).toEqual(FILE_BYTES);
          await expect(download).toBeFocused();
          await expect(page).toHaveURL("http://127.0.0.1:4173/workspace/downloads");
        }
        expect(transfers).toEqual([CONTENT_PATH, CONTENT_PATH]);
        expect(exported).toEqual(["?version=1.0.0", "?version=1.0.0"]);
        await tabTo(page, receipt);
        await expect(receipt).toHaveAttribute(
          "href",
          `/workspace/downloads?artifact=${ARTIFACT_ID}`,
        );
        await page.keyboard.press("Enter");
        await expect(page).toHaveURL(
          `http://127.0.0.1:4173/workspace/downloads?artifact=${ARTIFACT_ID}`,
        );
        await expect(page.locator('.download-item[aria-current="location"]')).toContainText(
          FILE_NAME,
        );
        await expect(page.locator('.download-item[aria-current="location"]')).toContainText(
          "Plugin pdf-toolkit 1.0.0",
        );
        const selected = page.locator('.download-item[aria-current="location"]');
        await visibleRecord(selected);
        await page.getByRole("main").focus();
        await tabTo(page, receipt);
        await page.keyboard.press("Enter");
        await visibleRecord(selected);
        expect(writes).toEqual(
          [0, 1].map(() => ({
            path: `/me/bundles/${bundle.bundle}/export`,
            search: "?version=1.0.0",
            method: "POST",
            body: null,
          })),
        );
        await page.screenshot({ path: test.info().outputPath("bundle-export-receipt.png") });
        finish();
      } finally {
        await fixture.close();
      }
    });
  }
}

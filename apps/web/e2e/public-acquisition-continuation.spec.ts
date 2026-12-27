import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  ARTIFACT_ROW,
  PLUGIN_DOWNLOAD_ARTIFACT,
  OWN_BUNDLE,
  PUBLICATION,
  PUBLISHER,
  PUBLIC_BUNDLE_PUBLICATION,
  platformResponse,
} from "../src/testing/fixtures/platform";
import { STATIC_KINDS, serveStatic } from "./stub";

const FILE_BYTES = Buffer.from("UEsFBgAAAAAAAAAAAAAAAAAAAAAAAA==", "base64");
const recentDownloads = [1, 2, 3].map((index) => ({
  ...ARTIFACT_ROW,
  artifact_id: `dddddddd-dddd-4ddd-8ddd-${String(index).padStart(12, "0")}`,
  skill_id: `eeeeeeee-eeee-4eee-8eee-${String(index).padStart(12, "0")}`,
  skill_version_id: `ffffffff-ffff-4fff-8fff-${String(index).padStart(12, "0")}`,
  file_name: `recent-package-${index}.zip`,
  content_hash: `sha256:recent-${index}`,
  created_at: "2026-09-11T00:00:00Z",
  download_count: 0,
}));
const bundleOverview = {
  bundles: [
    {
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
      },
    },
  ],
};
type Kind = "Skill" | "Bundle";

async function tabTo(page: Page, target: Locator, key = "Tab") {
  for (let step = 0; step < 120; step++) {
    if (await target.evaluate((element) => element === document.activeElement)) break;
    await page.keyboard.press(key);
  }
  await expect(target).toBeFocused();
  await expect(target).toBeInViewport({ ratio: 1 });
  await expect
    .poll(() =>
      target.evaluate((element) => {
        const header = document.querySelector(".app-header")!.getBoundingClientRect().bottom;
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
                return !hit || !element.contains(hit);
              }),
          ).length;
      }),
    )
    .toBe(0);
}

async function fixture(page: Page, kind: Kind, existing: boolean) {
  const artifact = {
    ...(kind === "Skill" ? ARTIFACT_ROW : PLUGIN_DOWNLOAD_ARTIFACT),
    size_bytes: FILE_BYTES.length,
  };
  const publication = kind === "Skill" ? PUBLICATION : "pdf-toolkit";
  const source = `/p/${PUBLISHER}/${publication}`;
  const address = `/publications/${PUBLISHER}/${publication}/acquisitions`;
  const content = `/downloads/${artifact.artifact_id}/content`;
  const writes: string[] = [];
  const transfers: string[] = [];
  const errors: string[] = [];
  let release = () => {};
  let received = () => {};
  let pending = Promise.resolve();
  let releaseLayout = () => {};
  const layout = existing
    ? Promise.resolve()
    : new Promise<void>((resolve) => (releaseLayout = resolve));
  page.on("pageerror", (error) => errors.push(String(error)));
  const server = createServer((request, response) => {
    transfers.push(request.url!);
    response
      .writeHead(200, {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${artifact.file_name}"`,
        "Content-Length": FILE_BYTES.length,
      })
      .end(FILE_BYTES);
  });
  const close = async () => {
    release();
    releaseLayout();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  };
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const port = server.address();
    if (!port || typeof port === "string") throw new Error("Expected a local download port");
    await page.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname === content)
        return route.continue({ url: `http://127.0.0.1:${port.port}${content}` });
      if (STATIC_KINDS.has(request.resourceType())) return serveStatic(route);
      if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) {
        writes.push(`${request.method()} ${url.pathname}${url.search}`);
        if (url.pathname !== address)
          return route.fulfill({ status: 405, json: { error: "unexpected fixture write" } });
        received();
        await pending;
        return route.fulfill({
          status: 201,
          json: {
            ...artifact,
            duplicate: existing || writes.length > 1,
            content_url: content,
          },
        });
      }
      if (url.pathname === "/downloads")
        return route.fulfill({
          json: { downloads: writes.length || existing ? [...recentDownloads, artifact] : [] },
        });
      if (url.pathname === "/me/bundles" || url.pathname === "/me/bundles/overview") {
        await layout;
        return route.fulfill({
          json: url.pathname.endsWith("/overview") ? bundleOverview : { bundles: [OWN_BUNDLE] },
        });
      }
      if (url.pathname === "/me/publications") await layout;
      if (url.pathname === `/publications/${PUBLISHER}/pdf-toolkit`)
        return route.fulfill({ json: PUBLIC_BUNDLE_PUBLICATION });
      const data = platformResponse(request.url());
      return route.fulfill({ status: data.status, json: data.body });
    });
    return {
      artifact,
      address,
      source,
      content,
      writes,
      transfers,
      errors,
      close,
      releaseLayout,
      hold: () => {
        const started = new Promise<void>((resolve) => (received = resolve));
        pending = new Promise<void>((resolve) => (release = resolve));
        return { started, release };
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}

async function visibleRecord(page: Page, filename: string) {
  const selected = page.locator('.download-item[aria-current="location"]');
  await expect(selected).toBeFocused();
  const label = selected.getByText(filename, { exact: true });
  await expect(label).toBeInViewport({ ratio: 1 });
  await expect
    .poll(() =>
      label.evaluate(
        (element) =>
          element.getBoundingClientRect().top -
          document.querySelector(".app-header")!.getBoundingClientRect().bottom,
      ),
    )
    .toBeGreaterThanOrEqual(0);
}

for (const width of [375, 1280]) {
  for (const kind of ["Skill", "Bundle"] as const) {
    for (const [leavesForm, existing] of [
      [false, false],
      [false, true],
      [true, false],
      [true, true],
    ]) {
      test(`a public ${kind} ${leavesForm ? "preserves the search draft" : "focuses its download"} across repeated acquisitions at ${width}px with ${existing ? "existing" : "empty"} delivery cache`, async ({
        page,
      }) => {
        const state = await fixture(page, kind, existing);
        try {
          await page.setViewportSize({ width, height: 900 });
          if (existing) {
            await page.goto("/workspace/downloads");
            await expect(page.getByText(state.artifact.file_name, { exact: true })).toBeVisible();
            await page.getByRole("main").focus();
            await tabTo(page, page.getByRole("link", { name: state.source, exact: true }));
            await page.keyboard.press("Enter");
            await expect(page).toHaveURL(`http://127.0.0.1:4173${state.source}`);
          } else await page.goto(state.source);
          const control = page.locator(".publication-acquire").getByRole("button");
          const download = page.getByRole("link", {
            name: `下載 ${state.artifact.file_name}`,
            exact: true,
          });
          const receipt = page.getByRole("link", { name: "在交付紀錄查看這一份", exact: true });
          const search = page.getByRole("banner").getByRole("searchbox");
          const guidance = page.locator('.publication-acquire [data-role="teaching"]');
          await expect(guidance).toHaveCount(0);
          const signature = page.locator(".publication-trust strong");
          await expect(signature).toContainText("平台不為套件加上數位簽章，也不驗簽。");
          await expect(signature).toBeVisible();
          for (const attempt of [0, 1]) {
            const { started, release } = state.hold();
            await expect(control).toBeEnabled();
            await page.getByRole("main").focus();
            await tabTo(page, control);
            await page.keyboard.press("Enter");
            await started;
            await expect(control).toBeDisabled();
            await expect(control).toHaveText("建立下載中…");
            if (leavesForm) await search.fill("保留這段搜尋草稿");
            release();
            await expect(download).toBeVisible();
            await expect(control).toBeEnabled();
            await expect(guidance).toContainText("下載後先解壓縮");
            await expect(guidance).toContainText(
              kind === "Skill" ? "單一小工具：依套件內的 INSTALL.md 安裝" : "沒有整包的 INSTALL.md",
            );
            await expect(guidance).not.toContainText(
              kind === "Skill" ? "沒有整包的 INSTALL.md" : "單一小工具：依套件內的 INSTALL.md 安裝",
            );
            await expect(page.locator(".publication-acquire strong")).toHaveCount(0);
            await expect(signature).toContainText("平台不為套件加上數位簽章，也不驗簽。");
            if (leavesForm) {
              await expect(search).toBeFocused();
              await expect(search).toHaveValue("保留這段搜尋草稿");
            } else await expect(download).toBeFocused();
            await page.getByRole("main").focus();
            for (const link of [download, receipt]) {
              await tabTo(page, link);
              await expect(link).toHaveAttribute("tabindex", "0");
            }
            await tabTo(page, download, "Shift+Tab");
            await expect(download).toHaveAttribute("href", state.content);
            const receivedFile = page.waitForEvent("download");
            await page.keyboard.press("Enter");
            const file = await receivedFile;
            expect(file.suggestedFilename()).toBe(state.artifact.file_name);
            expect(await file.failure()).toBeNull();
            const saved = test.info().outputPath(`received-public-${attempt}.zip`);
            await file.saveAs(saved);
            expect(await readFile(saved)).toEqual(FILE_BYTES);
            await expect(download).toBeFocused();
            await expect(page).toHaveURL(`http://127.0.0.1:4173${state.source}`);
          }
          await page.screenshot({ path: test.info().outputPath("public-download-guidance.png") });
          await tabTo(page, receipt);
          const destination = `/workspace/downloads?artifact=${state.artifact.artifact_id}`;
          await expect(receipt).toHaveAttribute("href", destination);
          await page.keyboard.press("Enter");
          await expect(page).toHaveURL(`http://127.0.0.1:4173${destination}`);
          await visibleRecord(page, state.artifact.file_name);
          expect(
            await page
              .locator("#delivery-history")
              .evaluate((element) =>
                Boolean(
                  element.compareDocumentPosition(document.getElementById("skill-publications")!) &
                  Node.DOCUMENT_POSITION_FOLLOWING,
                ),
              ),
          ).toBe(true);
          state.releaseLayout();
          await expect(page.locator(".bundle-version-item")).toHaveCount(1);
          await expect(page.locator(".bundle-publication")).toContainText("/p/");
          await expect(page.locator("#skill-publications .download-item").first()).toBeVisible();
          await page.evaluate(
            () =>
              new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
              ),
          );
          await visibleRecord(page, state.artifact.file_name);
          await expect(page.locator('.download-item[aria-current="location"]')).toContainText(
            kind === "Skill" ? "v2（最新）" : "Plugin pdf-toolkit 1.1.0",
          );
          await page.screenshot({ path: test.info().outputPath("public-delivery-record.png") });
          await page.goBack();
          await expect(page).toHaveURL(`http://127.0.0.1:4173${state.source}`);
          await expect(
            page.getByRole("heading", {
              level: 1,
              name: kind === "Skill" ? "PDF Summariser" : "pdf-toolkit",
              exact: true,
            }),
          ).toBeVisible();
          expect(state.writes).toEqual([`POST ${state.address}`, `POST ${state.address}`]);
          expect(state.transfers).toEqual([state.content, state.content]);
          expect(state.errors).toEqual([]);
        } finally {
          await state.close();
        }
      });
    }
  }
}

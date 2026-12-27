import { expect, test, type Page } from "@playwright/test";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { writeFile } from "node:fs/promises";
import AxeBuilder, { auditsAccessibility } from "./axe";
import { DOWNLOADS, PREVIEW, SKILL, VERSION } from "../src/testing/fixtures/platform";
import { STATIC_KINDS, serveStatic, stubPlatform } from "./stub";
import { platformResponse } from "../src/testing/fixtures/platform";

const artifact = { ...DOWNLOADS.downloads[0], duplicate: false };
const packagePath = `/skills/${SKILL}/versions/${VERSION}/packaging`;
const downloadName = `下載 ${artifact.file_name}`;
const buildButton = (page: Page) => page.getByRole("button", { name: "建立下載套件", exact: true });

async function openPackage(page: Page, width: number) {
  await page.context().route("**/*", (route) => {
    if (STATIC_KINDS.has(route.request().resourceType())) return serveStatic(route);
    const { body, status } = platformResponse(route.request().url());
    return route.fulfill({ status, json: body });
  });
  await stubPlatform(page);
  await page.setViewportSize({ width, height: 900 });
  await page.route("**/packaging/preview?*", (route) => {
    const query = new URL(route.request().url()).searchParams;
    return route.fulfill({
      json: {
        ...PREVIEW,
        target: query.get("target"),
        included_test_cases:
          query.get("include_test_cases") === "true" ? PREVIEW.included_test_cases : [],
      },
    });
  });
  await page.goto(`/skills/${SKILL}/package?version=${VERSION}`);
  await expect(buildButton(page)).toBeEnabled();
  await page.evaluate(() => document.fonts.ready);
}

async function verifyPageWidth(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    ),
  ).toBe(true);
  if (auditsAccessibility(test.info())) {
    const report = await new AxeBuilder({ page }).include("main").analyze();
    const area = new URL(page.url()).pathname.endsWith("/package") ? "package" : "records";
    await writeFile(test.info().outputPath(`accessibility-${area}.json`), JSON.stringify(report));
    expect(report.passes.length).toBeGreaterThan(0);
    expect(report.testEngine.version).not.toBe("not run");
    expect(report.violations).toEqual([]);
    expect(report.incomplete).toEqual([]);
  }
}

for (const width of [375, 1280]) {
  test(`a completed package brings its exact download into reach at ${width}px`, async ({
    page,
  }) => {
    await openPackage(page, width);
    let posts = 0;
    await page.route(`**${packagePath}`, (route) => {
      posts++;
      return route.fulfill({ status: 201, json: { ...artifact, duplicate: posts > 1 } });
    });
    const server = createServer((_request, response) => {
      response
        .writeHead(200, {
          "Content-Type": "application/zip",
          "Content-Disposition": `attachment; filename="${artifact.file_name}"`,
        })
        .end("fixture package bytes");
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    try {
      await page.route(`**/downloads/${artifact.artifact_id}/content`, (route) =>
        route.continue({
          url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/package.zip`,
        }),
      );
      await buildButton(page).click();
      const download = page.getByRole("link", { name: downloadName, exact: true });
      await expect(download).toBeFocused();
      await expect(download).toBeInViewport();
      await expect(download).toHaveAttribute("href", `/downloads/${artifact.artifact_id}/content`);
      await expect(
        page.getByRole("link", { name: "回到這一版，繼續發佈", exact: true }),
      ).toHaveAttribute("href", `/skills/${SKILL}/versions/${VERSION}`);
      await buildButton(page).click();
      await expect(page.getByRole("status").filter({ hasText: "已有相同套件" })).toBeAttached();
      await expect(download).toBeFocused();
      await expect(download).toBeInViewport();
      await page.screenshot({ path: test.info().outputPath("completed-package.png") });
      const received = page.waitForEvent("download");
      await download.click();
      expect((await received).suggestedFilename()).toBe(artifact.file_name);
      expect(posts).toBe(2);
      await verifyPageWidth(page);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test(`a response keeps its submitted settings without stealing a newer edit at ${width}px`, async ({
    page,
  }) => {
    await openPackage(page, width);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const requests: unknown[] = [];
    await page.route(`**${packagePath}`, async (route) => {
      requests.push(route.request().postDataJSON());
      await held;
      await route.fulfill({ status: 201, json: artifact });
    });
    try {
      await buildButton(page).click();
      await expect(
        page.getByRole("status").filter({ hasText: "正在建立這次提交的套件" }),
      ).toBeVisible();
      await page.locator('input[name="packaging-target"]').nth(1).check();
      const include = page.getByRole("checkbox", {
        name: "包含可散布的測試題與範例資料",
        exact: true,
      });
      await include.check();
      await include.focus();
      await expect(include).toBeFocused();
      release();
      await expect(
        page.getByRole("heading", { name: "這次提交的打包結果", exact: true }),
      ).toBeAttached();
      await expect(include).toBeFocused();
      await expect(include).toBeChecked();
      await expect(include).toBeInViewport();
      await expect(
        page.getByText(
          "這是上次提交的結果；目前選擇的版本、目標或測試題選項已有變更，尚未用目前設定建立套件。",
          { exact: true },
        ),
      ).toBeAttached();
      const receipt = page
        .getByRole("heading", { name: "這次提交的打包結果", exact: true })
        .locator("..");
      await expect(receipt).toContainText("standard");
      await expect(receipt).toContainText("不含測試題");
      expect(requests).toEqual([{ target: "standard", include_test_cases: false }]);
      await verifyPageWidth(page);
    } finally {
      release();
    }
  });

  for (const mode of ["network", "malformed", "empty", "wrong-version"] as const) {
    test(`${mode} acknowledgement permits verification without automatic resubmission at ${width}px`, async ({
      page,
    }) => {
      await openPackage(page, width);
      await page.locator('input[name="packaging-target"]').nth(1).check();
      const include = page.getByRole("checkbox", {
        name: "包含可散布的測試題與範例資料",
        exact: true,
      });
      await include.check();
      await expect(buildButton(page)).toBeEnabled();
      const submittedArtifact = {
        ...artifact,
        target: "claude-agent-sdk",
        includes_test_cases: true,
      };
      let posts = 0;
      const requests: unknown[] = [];
      await page.route(`**${packagePath}`, (route) => {
        posts++;
        requests.push(route.request().postDataJSON());
        if (mode === "network") return route.abort("failed");
        if (mode === "malformed")
          return route.fulfill({ status: 201, contentType: "application/json", body: "{" });
        return route.fulfill({
          status: 201,
          json:
            mode === "empty"
              ? {}
              : { ...submittedArtifact, skill_version_id: "11111111-1111-1111-1111-000000000000" },
        });
      });
      await page
        .context()
        .route("**/downloads", (route) =>
          new URL(route.request().url()).pathname === "/downloads"
            ? route.fulfill({ json: { downloads: [submittedArtifact] } })
            : route.fallback(),
        );
      await buildButton(page).click();
      const outcome = page.getByLabel("套件建立結果", { exact: true });
      await expect(outcome).toBeFocused();
      await expect(outcome).toContainText("無法確認套件是否已建立");
      await expect(outcome).toContainText("claude-agent-sdk");
      await expect(outcome).toContainText("包含測試題");
      await expect(include).toBeChecked();
      await expect(page.locator('input[name="packaging-target"]').nth(1)).toBeChecked();
      await expect(outcome).toBeInViewport();
      await page.screenshot({ path: test.info().outputPath("unconfirmed-package.png") });
      await expect(
        page.getByRole("button", { name: "核對後用目前設定重新建立", exact: true }),
      ).toBeEnabled();
      await expect(page.getByRole("link", { name: downloadName, exact: true })).toHaveCount(0);
      const context = page.getByRole("link", { name: "核對這一版的交付套件", exact: true });
      await expect(context).toHaveAttribute(
        "href",
        `/skills/${SKILL}/versions/${VERSION}#version-deliverables-title`,
      );
      await page.keyboard.press("Tab");
      await expect(context).toBeFocused();
      const opened = page.waitForEvent("popup");
      await page.getByRole("link", { name: "另開交付紀錄核對結果", exact: true }).click();
      const records = await opened;
      await expect(records.getByRole("heading", { name: "發佈與交付", exact: true })).toBeVisible();
      await expect(
        records.getByRole("heading", { name: "交付紀錄", exact: true }),
      ).toBeInViewport();
      await expect(records.locator("#delivery-history .download-item")).toContainText(
        artifact.file_name,
      );
      await expect(
        records.locator(`.download-item a[href="/downloads/${artifact.artifact_id}/content"]`),
      ).toBeVisible();
      await records.close();
      expect(posts).toBe(1);
      expect(requests).toEqual([{ target: "claude-agent-sdk", include_test_cases: true }]);
      await verifyPageWidth(page);
    });
  }

  test(`a non-servable receipt leads to its exact delivery record at ${width}px`, async ({
    page,
  }) => {
    await openPackage(page, width);
    const waiting = {
      ...artifact,
      status: "quarantined",
      servable: false,
      serve_state: { value: "quarantined", label: "掃描中", note: "掃描完成前不提供下載。" },
    };
    await page.route(`**${packagePath}`, (route) => route.fulfill({ status: 201, json: waiting }));
    await page.route("**/downloads", (route) => route.fulfill({ json: { downloads: [waiting] } }));
    await buildButton(page).click();
    const records = page.getByRole("link", { name: "在交付紀錄查看這一份", exact: true });
    await expect(records).toBeFocused();
    await expect(records).toBeInViewport();
    await expect(records).toHaveAttribute(
      "href",
      `/workspace/downloads?artifact=${artifact.artifact_id}`,
    );
    await expect(page.locator(`a[href="/downloads/${artifact.artifact_id}/content"]`)).toHaveCount(
      0,
    );
    await expect(page.getByText("掃描中；目前不能下載。", { exact: true })).toBeVisible();
    await verifyPageWidth(page);
    await records.click();
    await expect(page.locator('[aria-current="location"]')).toContainText(artifact.file_name);
    await expect(page.locator(`a[href="/downloads/${artifact.artifact_id}/content"]`)).toHaveCount(
      0,
    );
    await verifyPageWidth(page);
  });

  test(`changing versions preserves the submitted version's receipt at ${width}px`, async ({
    page,
  }) => {
    await openPackage(page, width);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(`**${packagePath}`, async (route) => {
      await held;
      return route.fulfill({ status: 201, json: artifact });
    });
    try {
      await buildButton(page).click();
      await expect(page.getByRole("button", { name: "打包中…", exact: true })).toBeDisabled();
      await page.getByText("換一個版本打包，或看這個版本的識別碼", { exact: true }).click();
      const version = page.getByLabel("小工具 Version", { exact: true });
      const older = await version.locator("option").nth(1).getAttribute("value");
      await version.focus();
      await version.selectOption(older!);
      await expect(version).toBeFocused();
      release();
      await expect(
        page.getByRole("heading", { name: "這次提交的打包結果", exact: true }),
      ).toBeAttached();
      await expect(
        page.getByRole("link", { name: "回到這一版，繼續發佈", exact: true }),
      ).toHaveAttribute("href", `/skills/${SKILL}/versions/${VERSION}`);
      await expect(
        page.getByText(
          "這是上次提交的結果；目前選擇的版本、目標或測試題選項已有變更，尚未用目前設定建立套件。",
          { exact: true },
        ),
      ).toBeAttached();
      expect(new URL(page.url()).searchParams.get("version")).toBe(older);
      await expect(version).toBeFocused();
    } finally {
      release();
    }
  });

  test(`pointer edits keep their viewport when a previous request finishes at ${width}px`, async ({
    page,
  }) => {
    await openPackage(page, width);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(`**${packagePath}`, async (route) => {
      await held;
      return route.fulfill({ status: 201, json: artifact });
    });
    try {
      await buildButton(page).click();
      await expect(page.getByRole("button", { name: "打包中…", exact: true })).toBeDisabled();
      const include = page.getByRole("checkbox", {
        name: "包含可散布的測試題與範例資料",
        exact: true,
      });
      await include.check();
      await expect(page.getByText("這些設定可以打包。", { exact: true })).toBeVisible();
      const before = await page.evaluate(() => scrollY);
      release();
      await expect(
        page.getByRole("heading", { name: "這次提交的打包結果", exact: true }),
      ).toBeAttached();
      await expect(page.getByRole("link", { name: downloadName, exact: true })).not.toBeFocused();
      expect(await page.evaluate(() => scrollY)).toBe(before);
      await expect(include).toBeChecked();
      await expect(include).toBeInViewport();
    } finally {
      release();
    }
  });

  test(`a definite refusal explains the reason and rechecks permission at ${width}px`, async ({
    page,
  }) => {
    await openPackage(page, width);
    let posts = 0;
    await page.route(`**${packagePath}`, (route) => {
      posts++;
      return route.fulfill({
        status: 422,
        json: { error: "目前授權不允許建立這份套件", blocked_reason: "not_redistributable" },
      });
    });
    await page.route("**/packaging/preview?*", (route) =>
      route.fulfill({
        json: {
          ...PREVIEW,
          allowed: false,
          blocked_reason: "not_redistributable",
          blocked_message: "目前授權不允許建立這份套件",
        },
      }),
    );
    await buildButton(page).click();
    const outcome = page.getByLabel("套件建立結果", { exact: true });
    await expect(outcome).toBeFocused();
    await expect(outcome).toContainText("套件沒有建立：目前授權不允許建立這份套件。");
    await expect(outcome).not.toContainText("無法確認套件是否已建立");
    await expect(buildButton(page)).toBeDisabled();
    expect(posts).toBe(1);
    await verifyPageWidth(page);
  });

  test(`focusing a control while waiting keeps the editing focus at ${width}px`, async ({
    page,
  }) => {
    await openPackage(page, width);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(`**${packagePath}`, async (route) => {
      await held;
      return route.fulfill({ status: 201, json: artifact });
    });
    try {
      await buildButton(page).click();
      await expect(page.getByRole("button", { name: "打包中…", exact: true })).toBeDisabled();
      await page.getByText("換一個版本打包，或看這個版本的識別碼", { exact: true }).click();
      const version = page.getByLabel("小工具 Version", { exact: true });
      await version.focus();
      await expect(version).toBeFocused();
      release();
      await expect(
        page.getByRole("heading", { name: "這次提交的打包結果", exact: true }),
      ).toBeAttached();
      await expect(version).toBeFocused();
      await expect(version).toBeInViewport();
    } finally {
      release();
    }
  });
}

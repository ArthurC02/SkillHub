import AxeBuilder from "./axe";
import { expect, test, type Page } from "@playwright/test";
import {
  OWN_PUBLICATION,
  OWN_PUBLICATIONS,
  OWN_PUBLISHER,
  SKILL,
  VERSION,
  SKILL_VERSIONS,
  skillDetail,
} from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

const owners = [
  {
    name: "workspace publisher",
    entry: "workspace",
    url: "/workspace/downloads",
    region: "發佈者名稱",
    what: "發佈者名稱",
    key: "publisher",
    path: "/me/publisher",
  },
  {
    name: "version publisher",
    entry: "version",
    url: `/skills/${SKILL}/versions/${VERSION}`,
    region: "發佈",
    what: "發佈者資訊",
    key: "publisher",
    path: "/me/publisher",
  },
  {
    name: "version publication",
    entry: "version",
    url: `/skills/${SKILL}/versions/${VERSION}`,
    region: "發佈",
    what: "發佈狀態",
    key: "publication",
    path: `/skills/${SKILL}/publication`,
  },
] as const;
type Owner = (typeof owners)[number];
type Scenario = {
  name: string;
  owner: Owner;
  phase: "initial" | "refresh" | "registration";
  invalid: unknown;
  postStatus?: number;
};
const scenarios: Scenario[] = [];
for (const owner of owners) {
  scenarios.push({
    name: owner.name + " invalid initial read",
    owner,
    phase: "initial",
    invalid: owner.key === "publisher" ? null : {},
  });
  scenarios.push({
    name: owner.name + " invalid cached refresh",
    owner,
    phase: "refresh",
    invalid: owner.key === "publisher" ? null : { ...OWN_PUBLICATION, status: "future" },
  });
  if (owner.key === "publisher")
    for (const postStatus of [409, 503])
      scenarios.push({
        name: owner.name + " invalid registration lookup after " + postStatus,
        owner,
        phase: "registration",
        invalid: null,
        postStatus,
      });
}
scenarios.push({
  name: "publication unknown initial status",
  owner: owners[2],
  phase: "initial",
  invalid: { ...OWN_PUBLICATION, status: "future" },
});
for (const [label, invalid] of [
  [
    "Bundle resource",
    {
      ...OWN_PUBLICATION,
      kind: "bundle",
      releases: [
        {
          ...OWN_PUBLICATION.releases[0],
          version_id: undefined,
          version_number: undefined,
          bundle_version: "1.0.0",
        },
      ],
    },
  ],
  [
    "Bundle resource with Skill identities",
    {
      ...OWN_PUBLICATION,
      kind: "bundle",
      releases: [{ ...OWN_PUBLICATION.releases[0], bundle_version: "1.0.0" }],
    },
  ],
  [
    "missing Skill release ID",
    { ...OWN_PUBLICATION, releases: [{ ...OWN_PUBLICATION.releases[0], version_id: undefined }] },
  ],
  [
    "missing Skill release number",
    {
      ...OWN_PUBLICATION,
      releases: [{ ...OWN_PUBLICATION.releases[0], version_number: undefined }],
    },
  ],
] as const) {
  for (const phase of ["initial", "refresh"] as const)
    scenarios.push({ name: `publication ${label} ${phase}`, owner: owners[2], phase, invalid });
}

const identitySkill = "ab12cd34-ef56-4789-8abc-000000000001";
const identityVersion = "cd12ab34-ef56-4789-8abc-000000000002";
const previousIdentityVersion = "ef12ab34-cd56-4789-8abc-000000000003";

for (const width of [375, 1280]) {
  for (const scenario of ["Release number", "Version number", "historical Release"] as const) {
    test(`publication release coherence ${scenario} at ${width}px`, async ({ page }, info) => {
      await stubPlatform(page);
      await page.setViewportSize({ width, height: 900 });
      const historical = scenario === "historical Release";
      const selectedId = historical ? previousIdentityVersion : identityVersion;
      const number = historical ? 1 : 2;
      let recovered = false;
      let release!: () => void;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      const reads = { version: 0, publication: 0 };
      const writes: string[] = [];
      page.on("request", (request) => {
        if (request.method() !== "GET") writes.push(request.method());
      });
      const latest = { ...SKILL_VERSIONS.versions[0], version_id: identityVersion };
      await page.route(`**/api/skills/${identitySkill}*`, (route) =>
        route.fulfill({
          json: { ...skillDetail(identitySkill, "Coherent tool"), version: latest },
        }),
      );
      await page.route("**/runs?**", (route) => route.fulfill({ json: { runs: [] } }));
      await page.route(`**/skills/${identitySkill}/versions`, async (route) => {
        reads.version++;
        if (recovered) await held;
        const selected = {
          ...SKILL_VERSIONS.versions[historical ? 1 : 0],
          version_id: selectedId,
          version_number: !recovered && scenario === "Version number" ? 3 : number,
        };
        return route.fulfill({ json: { versions: historical ? [latest, selected] : [selected] } });
      });
      await page.route(`**/skills/${identitySkill}/publication`, async (route) => {
        reads.publication++;
        if (recovered) await held;
        const selected = {
          ...OWN_PUBLICATION.releases[0],
          version_id: selectedId.toUpperCase(),
          version_number: !recovered && scenario !== "Version number" ? 3 : number,
        };
        return route.fulfill({
          json: {
            ...OWN_PUBLICATION,
            releases: historical
              ? [{ ...OWN_PUBLICATION.releases[0], version_id: identityVersion }, selected]
              : [selected],
          },
        });
      });
      await page.route("**/me/publications", (route) =>
        route.fulfill({
          json: {
            publications: [
              {
                ...OWN_PUBLICATIONS.publications[0],
                skill_id: identitySkill,
                latest_release: {
                  ...OWN_PUBLICATIONS.publications[0].latest_release!,
                  version_id: identityVersion,
                },
              },
            ],
          },
        }),
      );
      try {
        await page.goto(`/skills/${identitySkill}/versions/${selectedId.toUpperCase()}`);
        const section = page.getByRole("region", { name: "發佈", exact: true });
        await expect(section.getByRole("alert")).toContainText("版本序號與發佈資料對不上");
        await expect(section).not.toContainText("已有 Release");
        await expect(section).not.toContainText("還沒有 Release");
        await expect(section).not.toContainText("已列入 Catalog");
        await expect(section).not.toContainText("不適用");
        await expect(section.getByRole("button", { name: /^發佈 v/ })).toHaveCount(0);
        await expect(section.getByRole("button", { name: "撤回", exact: true })).toHaveCount(0);
        const retry = section.getByRole("button", { name: "重新讀取版本與發佈資料", exact: true });
        await expect(retry).toBeEnabled();
        await expect(
          page.getByRole("heading", {
            name: `v${scenario === "Version number" ? 3 : number}，${historical ? "歷史" : "最新"}版本`,
            exact: true,
          }),
        ).toBeVisible();
        const initialReads = { ...reads };
        await section.scrollIntoViewIfNeeded();
        await page.screenshot({ path: info.outputPath("release-coherence-unknown.png") });
        recovered = true;
        await retry.focus();
        await page.keyboard.press("Enter");
        await expect(
          section.getByRole("button", { name: "等待核對完成…", exact: true }),
        ).toBeDisabled();
        const heading = section.getByRole("heading", { name: "發佈", exact: true });
        await expect(heading).toBeFocused();
        await expect.poll(() => reads.version).toBeGreaterThan(initialReads.version);
        await expect.poll(() => reads.publication).toBeGreaterThan(initialReads.publication);
        release();
        await expect(section).toContainText(`v${number} 已有 Release`);
        await expect(section.getByRole("alert")).toHaveCount(0);
        await expect(
          section.getByRole("button", { name: `發佈 v${number}`, exact: true }),
        ).toBeEnabled();
        if (historical) {
          await expect(section).toContainText("Catalog 曝光狀態只描述");
          await expect(section).not.toContainText("已列入 Catalog");
        } else await expect(section).toContainText("已列入 Catalog");
        expect(writes).toEqual([]);
        const report = await new AxeBuilder({ page }).include("main").analyze();
        expect(report.violations).toEqual([]);
        expect(report.incomplete).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        await section.scrollIntoViewIfNeeded();
        await page.screenshot({ path: info.outputPath("release-coherence-recovered.png") });
      } finally {
        release();
      }
    });
  }
}

for (const width of [375, 1280]) {
  for (const scenario of [
    "selected case",
    "release case",
    "overview case",
    "older Release",
  ] as const) {
    test(`publication UUID identity ${scenario} at ${width}px`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: 900 });
      await stubPlatform(page);
      const older = scenario === "older Release";
      const selected = {
        ...SKILL_VERSIONS.versions[older ? 1 : 0],
        version_id: older
          ? previousIdentityVersion.toUpperCase()
          : scenario === "selected case" || scenario === "release case"
            ? identityVersion.toUpperCase()
            : identityVersion,
      };
      const latest = {
        ...SKILL_VERSIONS.versions[0],
        version_id: older ? identityVersion : selected.version_id,
      };
      const released =
        scenario === "release case" ? identityVersion.toUpperCase() : identityVersion;
      const ownerVersion =
        scenario === "overview case" || older ? identityVersion.toUpperCase() : identityVersion;
      const publication = {
        ...OWN_PUBLICATION,
        releases: [
          { ...OWN_PUBLICATION.releases[0], version_id: released },
          ...(older
            ? [
                {
                  ...OWN_PUBLICATION.releases[0],
                  version_id: previousIdentityVersion,
                  version_number: 1,
                },
              ]
            : []),
        ],
      };
      const writes: string[] = [];
      let overviewReads = 0;
      page.on("request", (request) => {
        if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) writes.push(request.method());
      });
      await page.route(`**/api/skills/${identitySkill}*`, (route) =>
        route.fulfill({ json: { ...skillDetail(identitySkill, "UUID skill"), version: latest } }),
      );
      await page.route(`**/skills/${identitySkill}/versions`, (route) =>
        route.fulfill({ json: { versions: older ? [latest, selected] : [selected] } }),
      );
      await page.route(`**/skills/${identitySkill}/publication`, (route) =>
        route.fulfill({ json: publication }),
      );
      await page.route("**/me/publications", (route) => {
        overviewReads++;
        return route.fulfill({
          json: {
            publications: [
              {
                ...OWN_PUBLICATIONS.publications[0],
                skill_id:
                  scenario === "overview case" ? identitySkill.toUpperCase() : identitySkill,
                latest_release: {
                  ...OWN_PUBLICATIONS.publications[0].latest_release!,
                  version_id: ownerVersion,
                },
              },
            ],
          },
        });
      });
      await page.goto(`/skills/${identitySkill}/versions/${selected.version_id}`);
      const section = page.getByRole("region", { name: "發佈", exact: true });
      await expect(section).toContainText(`v${selected.version_number} 已有 Release`);
      await expect(section).not.toContainText("還沒有 Release");
      if (older) {
        await expect(section).toContainText("Catalog 曝光狀態只描述");
        await expect(section).not.toContainText("已列入 Catalog");
        await expect(section.getByRole("link", { name: "最新 Release v2" })).toHaveAttribute(
          "href",
          `/skills/${identitySkill}/versions/${ownerVersion}`,
        );
      } else {
        await expect(section).toContainText("已列入 Catalog");
        await expect(section).not.toContainText("不適用");
      }
      expect(overviewReads).toBe(1);
      expect(writes).toEqual([]);
      const report = await new AxeBuilder({ page }).include("main").analyze();
      expect(report.violations).toEqual([]);
      expect(report.incomplete).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await section.scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath("publication-uuid-identity.png") });
    });
  }
}

for (const width of [375, 1280]) {
  for (const scenario of scenarios) {
    test(`owner detail ${scenario.name} at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: width === 375 ? "light" : "dark" });
      const { reads, writes, ready } = await stubOwnerRead(page, scenario);
      const { owner } = scenario;
      await Promise.all([ready, page.goto(owner.url)]);
      const section = page.getByRole("region", { name: owner.region, exact: true });
      if (scenario.phase === "refresh") {
        await expect(section).toContainText(
          owner.entry === "workspace" ? OWN_PUBLISHER.name : "狀態：已發佈",
        );
        await page.locator('a[href="/policy"]').first().click();
        await expect(
          page.getByRole("heading", { name: "資料保存政策", exact: true }),
        ).toBeVisible();
        await Promise.all([ownerReadResponse(page, owner.path), page.goBack()]);
      }
      if (scenario.phase === "registration") {
        const publisherName = section.getByRole("textbox", { name: "發佈者名稱", exact: true });
        await publisherName.fill("kept-after-invalid-read");
        await Promise.all([ownerReadResponse(page, owner.path), publisherName.press("Enter")]);
      }
      await expect(
        section.getByRole("alert").filter({ hasText: `暫時無法讀取${owner.what}` }),
      ).toBeVisible();
      if (scenario.phase === "registration")
        await expect(
          section.getByRole("alert").filter({ hasText: "註冊「kept-after-invalid-read」" }),
        ).toBeVisible();
      await expect(section).not.toContainText("狀態：已發佈");
      await expect(section).not.toContainText("已撤回");
      await expect(section).not.toContainText("還沒有註冊發佈者名稱");
      await expect(section.getByRole("textbox")).toHaveCount(0);
      await expect(section.getByRole("button", { name: "發佈 v2", exact: true })).toHaveCount(0);
      await expect(section.getByRole("button", { name: "撤回", exact: true })).toHaveCount(0);
      const accessibility = await new AxeBuilder({ page }).include("main").analyze();
      expect(accessibility.violations).toEqual([]);
      expect(accessibility.incomplete).toEqual([]);
      if (scenario.phase === "initial") {
        await section.scrollIntoViewIfNeeded();
        await page.screenshot({ path: test.info().outputPath("owner-read-unknown.png") });
      }
      const before = { ...reads };
      await Promise.all([
        ownerReadResponse(page, owner.path),
        section.getByRole("button", { name: "再試一次", exact: true }).click(),
      ]);
      await assertOwnerRecovered(page, scenario);
      expect(reads.publisher - before.publisher).toBe(owner.key === "publisher" ? 1 : 0);
      expect(reads.publication - before.publication).toBe(owner.key === "publication" ? 1 : 0);
      expect(writes).toEqual(
        scenario.phase === "registration" ? [{ name: "kept-after-invalid-read" }] : [],
      );
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    });
  }
}

function ownerReadResponse(page: Page, path: string) {
  return page.waitForResponse(
    (reply) => reply.request().method() === "GET" && new URL(reply.url()).pathname.endsWith(path),
  );
}

async function stubOwnerRead(page: Page, scenario: Scenario) {
  await stubPlatform(page);
  const reads = { publisher: 0, publication: 0 };
  const writes: unknown[] = [];
  for (const [key, path, valid] of [
    ["publisher", "/me/publisher", OWN_PUBLISHER],
    ["publication", `/skills/${SKILL}/publication`, OWN_PUBLICATION],
  ] as const) {
    await page.route(`**${path}`, (route) => {
      if (route.request().method() !== "GET") {
        expect(scenario.phase).toBe("registration");
        expect(key).toBe("publisher");
        expect(route.request().method()).toBe("POST");
        writes.push(route.request().postDataJSON());
        return route.fulfill({
          status: scenario.postStatus,
          json:
            scenario.postStatus === 409
              ? { error: "publisher name is taken", reason: "name_taken" }
              : { error: "upstream unavailable" },
        });
      }
      reads[key] += 1;
      if (key !== scenario.owner.key) return route.fulfill({ json: valid });
      if (scenario.phase === "registration" && reads[key] !== 2)
        return route.fulfill({ status: 404, json: { error: "no publisher" } });
      return route.fulfill({
        json: reads[key] === (scenario.phase === "initial" ? 1 : 2) ? scenario.invalid : valid,
      });
    });
  }
  const ready = Promise.all([
    ownerReadResponse(page, "/me/publisher"),
    ...(scenario.owner.entry === "version"
      ? [ownerReadResponse(page, `/skills/${SKILL}/publication`)]
      : []),
  ]);
  return { reads, writes, ready };
}

async function assertOwnerRecovered(page: Page, scenario: Scenario) {
  const section = page.getByRole("region", { name: scenario.owner.region, exact: true });
  if (scenario.phase === "registration") {
    await expect(section.getByRole("textbox", { name: "發佈者名稱", exact: true })).toHaveValue(
      "kept-after-invalid-read",
    );
    await expect(section.getByRole("alert")).toHaveText(
      scenario.postStatus === 409
        ? "註冊「kept-after-invalid-read」：這個名稱已經被別人取走了，換一個名稱再試一次。"
        : "註冊「kept-after-invalid-read」：尚未確認註冊是否已完成；請先確認最新狀態，再決定是否重送。",
    );
  } else {
    await expect(section).toContainText(
      scenario.owner.entry === "workspace" ? OWN_PUBLISHER.name : "狀態：已發佈",
    );
    await expect(section.getByRole("alert")).toHaveCount(0);
  }
  await expect(
    section.getByRole("heading", { name: scenario.owner.region, exact: true }),
  ).toBeFocused();
}

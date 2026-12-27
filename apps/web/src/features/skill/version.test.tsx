import { StrictMode, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { onlineManager, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { queryClient } from "../../core/api/queryClient";
import { queryKeys } from "../../core/api/queryKeys";
import {
  ME,
  IMPORT_LIMITS,
  OWN_PUBLICATION,
  OWN_PUBLICATIONS,
  OWN_PUBLISHER,
  SKILL,
  SKILL_B,
  SKILL_VERSIONS,
  VERSION,
  VERSION_DIFF,
  skillDetail,
} from "../../testing/fixtures/platform";
import { SkillVersion } from "./version/SkillVersion.page";
import { DEFAULT_WAIT_MS, pollUntil } from "../../testing/poll";

let container: HTMLDivElement;
let root: Root;
let routeVersion = VERSION;
let routeSkill = SKILL;
const requestMethods: string[] = [];
const scrollIntoView = HTMLElement.prototype.scrollIntoView;

const RUN_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TEST_CASE_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    params,
    search,
    children,
    className,
    ...rest
  }: {
    to: string;
    params?: Record<string, string>;
    search?: Record<string, string | undefined>;
    children?: unknown;
    className?: string;
    [key: string]: unknown;
  }) => {
    const path = Object.entries(params ?? {}).reduce(
      (current, [key, value]) => current.replace(`$${key}`, value),
      to,
    );
    const query = new URLSearchParams(
      Object.entries(search ?? {}).filter((entry): entry is [string, string] => Boolean(entry[1])),
    );
    return (
      <a className={className} href={`${path}${query.size ? `?${query}` : ""}`} {...rest}>
        {children as never}
      </a>
    );
  },
  useParams: () => ({ skillId: routeSkill, versionId: routeVersion }),
}));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  onlineManager.setOnline(true);
  HTMLElement.prototype.scrollIntoView = vi.fn();
  routeSkill = SKILL;
  routeVersion = VERSION;
  queryClient.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container.remove();
  vi.unstubAllGlobals();
  onlineManager.setOnline(true);
  if (scrollIntoView) HTMLElement.prototype.scrollIntoView = scrollIntoView;
  else delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
});

function json(body: unknown, status = 200) {
  return Promise.resolve(
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }),
  );
}

function runItem(overrides: Record<string, unknown> = {}) {
  return {
    run_id: RUN_ID,
    status: "succeeded",
    evaluation: { value: "not_evaluated", label: "未評估", note: "尚未產生判定。" },
    skill_id: SKILL,
    skill_name: "PDF Summariser",
    skill_version_id: VERSION,
    test_case_id: TEST_CASE_ID,
    provider: "sandbox",
    cleanup_status: { value: "cleaned", label: "已清理", note: "隔離環境已清理。" },
    created_at: "2026-09-28T10:00:00Z",
    finished_at: "2026-09-28T10:01:00Z",
    ...overrides,
  };
}

function downloadArtifact(overrides: Record<string, unknown> = {}) {
  return {
    artifact_id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    skill_id: SKILL,
    skill_version_id: VERSION,
    target: "standard",
    file_name: "pdf-summariser-v2.zip",
    size_bytes: 2048,
    content_hash: "content-hash",
    manifest_hash: "manifest-hash",
    status: "available",
    servable: true,
    serve_state: { value: "available", label: "可下載", note: "" },
    version_number: 2,
    latest_version_number: 2,
    version_state: { value: "current", label: "目前版本", note: "" },
    expires_at: "2026-10-28T10:00:00Z",
    created_at: "2026-09-28T10:00:00Z",
    download_count: 0,
    includes_test_cases: true,
    ...overrides,
  };
}

function stubVersions(
  versions = SKILL_VERSIONS,
  runs: { body?: unknown; status?: number } = { body: { runs: [] } },
  creation?: { enabled?: boolean; body?: unknown; status?: number },
  downloads: { body?: unknown; status?: number } = { body: { downloads: [] } },
) {
  const skill = skillDetail(routeSkill.toLowerCase(), "PDF Summariser");
  skill.version = versions.versions[0] ?? skill.version;
  requestMethods.length = 0;
  const calls: string[] = [];
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const url = String(input).replace(/^https?:\/\/[^/]+/, "");
    calls.push(url);
    requestMethods.push(init?.method ?? "GET");
    const path = url.split("?")[0];
    const routes: Record<string, () => Promise<Response>> = {
      "/me": () => json({ ...ME, features: { creation_skill: creation?.enabled === true } }),
      "/creation-sessions": () => json(creation?.body ?? [], creation?.status ?? 200),
      [`/api/skills/${skill.skill_id}`]: () => json(skill),
      [`/skills/${skill.skill_id}/versions`]: () => json(versions),
      "/me/publisher": () => json(OWN_PUBLISHER),
      [`/skills/${skill.skill_id}/publication`]: () => json(OWN_PUBLICATION),
      "/me/publications": () => json(OWN_PUBLICATIONS),
      [`/skills/${skill.skill_id}/diff`]: () => json(VERSION_DIFF),
      "/runs": () => json(runs.body ?? { error: "unavailable" }, runs.status ?? 200),
      "/downloads": () => json(downloads.body ?? { error: "unavailable" }, downloads.status ?? 200),
    };
    return (routes[path] ?? routes[path.toLowerCase()])?.() ?? json({ error: "not found" }, 404);
  });
  return calls;
}

function creationSession() {
  return {
    id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    revision: 7,
    state: "saved",
    snapshot: {
      messages: [],
      brief: "整理採購文件並產生摘要",
      brief_confirmed: true,
      acceptance_criteria: [],
      diagram_understanding: "",
      diagram_confirmed: false,
      references: [],
      pending_action: "",
      budget_credits: 650,
      reserved_credits: 0,
      usage_unknown: false,
      steps: 4,
      tool_calls: 1,
      candidate: { skill_id: SKILL, version_id: VERSION },
    },
    created_at: "2026-09-27T09:00:00Z",
    updated_at: "2026-09-28T09:30:00Z",
    expires_at: "2026-12-27T09:00:00Z",
    deadline: "2026-09-27T10:00:00Z",
  };
}

async function render(settled: () => boolean) {
  await act(async () => {
    root = createRoot(container);
    root.render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <SkillVersion />
        </QueryClientProvider>
      </StrictMode>,
    );
  });
  await waitFor(settled);
}

function waitFor(done: () => boolean, timeoutMs = DEFAULT_WAIT_MS) {
  return pollUntil(done, () => container.textContent, timeoutMs, { flushBeforeFirstCheck: true });
}

const text = () => container.textContent ?? "";

async function settleReads() {
  await waitFor(
    () =>
      queryClient.getQueryState(queryKeys.me)?.status === "success" && !queryClient.isFetching(),
  );
  await act(async () => {});
}

test("an owned immutable version becomes one shareable context for validation, package and release", async () => {
  stubVersions();
  await render(() => text().includes("已列入 Catalog"));

  expect(text()).toContain("v2，最新版本");
  expect(text()).toContain("已有 Release");
  expect(text()).toContain("已列入 Catalog");
  expect(container.querySelector("#skill-version-file")).not.toBeNull();
  expect(
    container.querySelector(`a[href="/lab/test-cases?skill=${SKILL}&version=${VERSION}"]`),
  ).not.toBeNull();
  expect(
    container.querySelector(`a[href="/skills/${SKILL}/package?version=${VERSION}"]`),
  ).not.toBeNull();
  expect(
    container.querySelector(`a[href="/workspace/downloads?bundleVersion=${VERSION}"]`),
  ).not.toBeNull();
  expect(
    container.querySelector(`a[href="/skills/${SKILL}/versions/${VERSION}"][aria-current="page"]`),
  ).not.toBeNull();
  const facts = container.querySelector("#version-facts-title")!.closest("section")!;
  const continuation = container.querySelector("#version-continuation-title")!.closest("section")!;
  const evidence = container.querySelector("#version-evidence-title")!.closest("section")!;
  expect(facts.compareDocumentPosition(continuation) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(
    0,
  );
  expect(
    continuation.compareDocumentPosition(evidence) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).not.toBe(0);
  await settleReads();
  expect(text()).not.toContain("Activity");
  expect(text()).not.toContain("Studio 歷程");
});

const IDENTITY_SKILL = "ab12cd34-ef56-4789-8abc-000000000001";
const IDENTITY_VERSION = "cd12ab34-ef56-4789-8abc-000000000002";

function stubVersionIdentity(
  summaryUpper = false,
  artifactSkillUpper = false,
  artifactVersionUpper = false,
) {
  const selected = {
    ...SKILL_VERSIONS.versions[0],
    version_id: summaryUpper ? IDENTITY_VERSION.toUpperCase() : IDENTITY_VERSION,
  };
  routeSkill = IDENTITY_SKILL;
  const calls = stubVersions(
    { versions: [selected, SKILL_VERSIONS.versions[1]] },
    { body: { runs: [] } },
    undefined,
    {
      body: {
        downloads: [
          downloadArtifact({
            skill_id: artifactSkillUpper ? IDENTITY_SKILL.toUpperCase() : IDENTITY_SKILL,
            skill_version_id: artifactVersionUpper
              ? IDENTITY_VERSION.toUpperCase()
              : IDENTITY_VERSION,
          }),
        ],
      },
    },
  );
  return { selected, calls };
}

test.each(Array.from({ length: 8 }, (_, bits) => ({ bits })))(
  "version UUID identity route case $bits keeps its exact continuation and active version",
  async ({ bits }) => {
    const { selected, calls } = stubVersionIdentity(Boolean(bits & 2));
    routeVersion = bits & 1 ? IDENTITY_VERSION.toUpperCase() : IDENTITY_VERSION;
    routeSkill = bits & 4 ? IDENTITY_SKILL.toUpperCase() : IDENTITY_SKILL;
    await render(() => queryClient.isFetching() === 0);
    expect(text()).toContain("PDF Summariser v2");
    expect(text()).not.toContain("無法開啟這個版本");
    expect(
      container
        .querySelector(`.version-workspace-list a[aria-current="page"]`)
        ?.getAttribute("href"),
    ).toBe(`/skills/${IDENTITY_SKILL}/versions/${selected.version_id}`);
    expect(
      container.querySelector(
        `a[href="/skills/${IDENTITY_SKILL}/package?version=${selected.version_id}"]`,
      ),
    ).not.toBeNull();
    expect(
      container.querySelector(
        `a[href="/lab/test-cases?skill=${IDENTITY_SKILL}&version=${selected.version_id}"]`,
      ),
    ).not.toBeNull();
    expect(container.querySelector("#skill-version-file")).not.toBeNull();
    expect(calls.some((call) => call.includes(`skill_version_id=${selected.version_id}`))).toBe(
      true,
    );
    expect(requestMethods.every((method) => method === "GET")).toBe(true);
  },
);

test.each([
  [false, false],
  [false, true],
  [true, false],
  [true, true],
])(
  "version UUID identity delivery skillUpper=%s versionUpper=%s keeps the saved package",
  async (skillUpper, versionUpper) => {
    stubVersionIdentity(false, skillUpper, versionUpper);
    routeVersion = IDENTITY_VERSION;
    await render(() => queryClient.isFetching() === 0);
    expect(container.querySelectorAll("[data-version-deliverable]")).toHaveLength(1);
    expect(text()).toContain("pdf-summariser-v2.zip");
    expect(text()).not.toContain("這一版還沒有交付套件");
    expect(requestMethods.every((method) => method === "GET")).toBe(true);
  },
);

test("version UUID identity case-only navigation retains the upload file and focus", async () => {
  stubVersionIdentity();
  routeVersion = IDENTITY_VERSION;
  await render(() => container.querySelector("#skill-version-file") !== null);
  await selectVersionFile();
  const input = container.querySelector<HTMLInputElement>("#skill-version-file")!;
  input.focus();
  routeSkill = IDENTITY_SKILL.toUpperCase();
  routeVersion = IDENTITY_VERSION.toUpperCase();
  await act(async () =>
    root.render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <SkillVersion />
        </QueryClientProvider>
      </StrictMode>,
    ),
  );
  await settleReads();
  expect(container.querySelector("#skill-version-file")).toBe(input);
  expect(input.files?.[0]?.name).toBe("private.zip");
  expect(document.activeElement).toBe(input);
  expect(text()).toContain("PDF Summariser v2");
  expect(requestMethods.every((method) => method === "GET")).toBe(true);
});

test("version UUID identity unreadable delivery history stays unknown", async () => {
  stubVersionIdentity();
  routeVersion = IDENTITY_VERSION.toUpperCase();
  const previousFetch = globalThis.fetch;
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) =>
    String(input).endsWith("/downloads")
      ? json({ error: "service unavailable" }, 503)
      : previousFetch(input, init),
  );
  await render(() => queryClient.isFetching() === 0);
  expect(text()).toContain("暫時無法讀取這一版的交付套件");
  expect(text()).not.toContain("這一版還沒有交付套件");
  expect(container.querySelectorAll("[data-version-deliverable]")).toHaveLength(0);
});

test("version UUID identity refreshed casing retains the distribution confirmation", async () => {
  const { selected } = stubVersionIdentity();
  routeVersion = IDENTITY_VERSION;
  const previousFetch = globalThis.fetch;
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) =>
    String(input).split("?")[0] === `/api/skills/${IDENTITY_SKILL}`
      ? json({
          ...skillDetail(IDENTITY_SKILL, "PDF Summariser"),
          version: selected,
          redistribution: { value: "self_supplied" },
        })
      : previousFetch(input, init),
  );
  const rightsBox = () =>
    Array.from(container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')).find((box) =>
      box.closest("label")?.textContent?.includes("我有權散布這些內容"),
    );
  await render(() => rightsBox() !== undefined);
  const box = rightsBox()!;
  await act(async () => box.click());
  box.focus();
  await act(async () =>
    queryClient.setQueryData(queryKeys.skills.versions(IDENTITY_SKILL), {
      versions: [
        { ...selected, version_id: IDENTITY_VERSION.toUpperCase() },
        SKILL_VERSIONS.versions[1],
      ],
    }),
  );
  await waitFor(() => queryClient.isFetching() === 0);
  expect(rightsBox()).toBe(box);
  expect(box.checked).toBe(true);
  expect(document.activeElement).toBe(box);
});

test.each([
  "release",
  "version",
  "publication failure",
  "version failure",
  "pending",
  "offline",
] as const)(
  "publication release coherence $0 rereads both sources without resending writes",
  async (mode) => {
    stubVersions();
    let recovered = false;
    let failed = true;
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const reads = { version: 0, publication: 0 };
    const writes: string[] = [];
    const previousFetch = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      if (init?.method && init.method !== "GET") writes.push(init.method);
      const path = String(input).split("?")[0];
      if (path === `/skills/${SKILL}/versions`) {
        reads.version++;
        if (recovered && mode === "pending") await held;
        if (recovered && failed && mode === "version failure")
          return json({ error: "service unavailable" }, 503);
        return json({
          versions: [
            {
              ...SKILL_VERSIONS.versions[0],
              version_number: !recovered && (mode === "version" || mode === "pending") ? 3 : 2,
            },
          ],
        });
      }
      if (path === `/skills/${SKILL}/publication`) {
        reads.publication++;
        if (recovered && failed && mode === "publication failure")
          return json({ error: "service unavailable" }, 503);
        return json({
          ...OWN_PUBLICATION,
          releases: [
            {
              ...OWN_PUBLICATION.releases[0],
              version_number: !recovered && mode !== "version" && mode !== "pending" ? 3 : 2,
            },
          ],
        });
      }
      return previousFetch(input, init);
    });
    await render(
      () => text().includes("狀態：已發佈") || text().includes("版本序號與發佈資料對不上"),
    );
    expect(text()).toContain("版本序號與發佈資料對不上");
    expect(text()).not.toContain("已有 Release");
    await waitFor(() => queryClient.isFetching() === 0);
    const initialReads = { ...reads };
    expect(initialReads.version).toBeGreaterThanOrEqual(1);
    expect(initialReads.publication).toBe(1);
    const retry = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
      (button) => button.textContent === "重新讀取版本與發佈資料",
    )!;
    recovered = true;
    try {
      if (mode === "offline") onlineManager.setOnline(false);
      await act(async () => retry.click());
      if (mode === "pending" || mode === "offline") {
        await waitFor(
          () =>
            queryClient.getQueryState(queryKeys.publishing.ownPublication(SKILL))?.fetchStatus ===
            (mode === "offline" ? "paused" : "idle"),
        );
        expect(retry.disabled).toBe(true);
        expect(text()).toContain("等待核對完成");
        expect(text()).not.toContain("已有 Release");
        expect(writes).toEqual([]);
        expect(document.activeElement?.textContent).toBe("發佈");
        if (mode === "pending") release();
        else await act(async () => onlineManager.setOnline(true));
      }
      if (mode === "publication failure" || mode === "version failure") {
        await waitFor(() =>
          text().includes(
            mode === "publication failure" ? "暫時無法讀取發佈狀態" : "暫時無法讀取版本脈絡",
          ),
        );
        expect(text()).not.toContain("已有 Release");
        expect(text()).not.toContain("還沒有 Release");
        failed = false;
        const retrySection =
          mode === "publication failure"
            ? Array.from(container.querySelectorAll("h2"))
                .find((heading) => heading.textContent === "發佈")!
                .closest("section")!
            : container;
        const readRetry = Array.from(
          retrySection.querySelectorAll<HTMLButtonElement>("button"),
        ).find((button) => button.textContent === "再試一次")!;
        await act(async () => readRetry.click());
      }
      await waitFor(() => text().includes("v2 已有 Release") && text().includes("已列入 Catalog"));
      expect(text()).not.toContain("版本序號與發佈資料對不上");
      expect(text()).toContain("已列入 Catalog");
      expect(reads.version).toBeGreaterThanOrEqual(initialReads.version + 1);
      expect(reads.publication).toBeGreaterThanOrEqual(initialReads.publication + 1);
      expect(writes).toEqual([]);
    } finally {
      release();
      await act(async () => onlineManager.setOnline(true));
    }
  },
);

test("switching to another version asks for the distribution right again", async () => {
  stubVersions();
  const previousFetch = globalThis.fetch;
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) =>
    String(input).split("?")[0].endsWith(`/api/skills/${SKILL}`)
      ? json({
          ...skillDetail(SKILL, "PDF Summariser"),
          redistribution: { value: "self_supplied" },
        })
      : previousFetch(input, init),
  );
  const rightsBox = () =>
    Array.from(container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')).find((box) =>
      box.closest("label")?.textContent?.includes("我有權散布這些內容"),
    );
  await render(() => rightsBox() !== undefined);
  await act(async () => rightsBox()!.click());
  expect(rightsBox()!.checked).toBe(true);

  routeVersion = SKILL_VERSIONS.versions[1].version_id;
  await act(async () =>
    root.render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <SkillVersion />
        </QueryClientProvider>
      </StrictMode>,
    ),
  );
  await waitFor(() => text().includes("v1，歷史版本") && rightsBox() !== undefined);
  expect(rightsBox()!.checked).toBe(false);
});

test.each([
  ["generated", false],
  ["self_supplied", true],
] as const)(
  "a %s 小工具 offers the version upload only when the platform would accept one (%s)",
  async (value, accepted) => {
    stubVersions();
    const previousFetch = globalThis.fetch;
    vi.stubGlobal("fetch", (input: string, init?: RequestInit) =>
      String(input).split("?")[0].endsWith(`/api/skills/${SKILL}`)
        ? json({ ...skillDetail(SKILL, "PDF Summariser"), redistribution: { value } })
        : previousFetch(input, init),
    );
    await render(() => text().includes("已列入 Catalog"));

    expect(container.querySelector("#skill-version-file") !== null).toBe(accepted);
    const importLink = container.querySelector('a[href="/workspace/import"]');
    expect(importLink?.textContent === "把套件匯入成一個新的小工具").toBe(!accepted);
    expect(text().includes("生成的小工具不接受上傳的新版本")).toBe(!accepted);
  },
);

test("a historical version labels the current 小工具 summary without presenting it as version content", async () => {
  routeVersion = SKILL_VERSIONS.versions[1].version_id;
  stubVersions();
  await render(() => text().includes("v1，歷史版本"));

  const summary = container.querySelector('[data-role="skill-current-summary"]');
  expect(summary?.textContent).toContain("小工具目前說明");
  expect(summary?.textContent).toContain("把 PDF 整理成摘要");
});

test("a version from another 小工具 cannot expose publish, upload or package actions", async () => {
  routeVersion = "99999999-9999-4999-8999-999999999999";
  const calls = stubVersions();
  await render(() => text().includes("無法開啟這個版本"));

  expect(text()).toContain("這個版本不屬於目前的小工具");
  expect(container.querySelector("#skill-version-file")).toBeNull();
  expect(container.querySelector('a[href*="/package"]')).toBeNull();
  expect(calls).not.toContain("/me/publisher");
  expect(calls).not.toContain(`/skills/${SKILL}/publication`);
  expect(calls.some((call) => call.startsWith("/runs?"))).toBe(false);
  expect(calls).not.toContain("/downloads");
});

test("a version keeps only its exact 小工具 delivery artifacts and preserves owner state", async () => {
  const artifact = downloadArtifact({
    servable: false,
    serve_state: { value: "expired", label: "已過期", note: "檔案已刪除。" },
  });
  stubVersions(SKILL_VERSIONS, { body: { runs: [] } }, undefined, {
    body: {
      downloads: [
        artifact,
        downloadArtifact({
          artifact_id: "ffffffff-ffff-4fff-8fff-ffffffffffff",
          skill_id: "11111111-1111-4111-8111-111111111111",
        }),
        downloadArtifact({
          artifact_id: "22222222-2222-4222-8222-222222222222",
          skill_version_id: "33333333-3333-4333-8333-333333333333",
        }),
        downloadArtifact({
          artifact_id: "44444444-4444-4444-8444-444444444444",
          skill_id: undefined,
          skill_version_id: undefined,
          plugin: { name: "review-kit", version: "1.0.0", members: [] },
          file_name: "review-kit.zip",
        }),
      ],
    },
  });
  await render(() => text().includes("pdf-summariser-v2.zip"));

  expect(text()).toContain("這一版的交付套件");
  expect(text()).toContain("已過期");
  expect(text()).not.toContain("review-kit.zip");
  expect(container.querySelectorAll("[data-version-deliverable]")).toHaveLength(1);
  expect(
    container.querySelector(`a[href="/workspace/downloads?artifact=${artifact.artifact_id}"]`),
  ).not.toBeNull();
});

test("a delivery history read failure is not presented as no package for the version", async () => {
  stubVersions(SKILL_VERSIONS, { body: { runs: [] } }, undefined, { status: 503 });
  await render(() => Boolean(container.querySelector('[role="alert"]')));

  expect(text()).toContain("暫時無法讀取這一版的交付套件");
  expect(text()).not.toContain("這一版還沒有交付套件");
});

test("a version with no delivery artifacts states bounded absence", async () => {
  stubVersions();
  await render(() => text().includes("這一版還沒有交付套件"));

  expect(text()).toContain("完成打包後，套件與保留狀態會留在這裡");
});

test("an immutable version shows exact run evidence without collapsing execution and verdict", async () => {
  const calls = stubVersions(SKILL_VERSIONS, {
    body: {
      runs: [
        runItem(),
        runItem({
          run_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
          status: "failed",
          status_reason: "Sandbox stopped before completion.",
          evaluation: { value: "partially_met", label: "部分符合", note: "部分條件有證據。" },
          failure_class: { value: "sandbox", label: "隔離環境", note: "執行環境已停止。" },
        }),
      ],
    },
  });
  await render(() => text().includes("驗證證據"));

  expect(calls.some((call) => call.includes(`skill_version_id=${VERSION}`))).toBe(true);
  expect(text()).toContain("執行狀態：執行完成");
  expect(text()).toContain("任務判定：未評估");
  expect(text()).not.toContain("任務判定：符合");
  expect(text()).toContain("執行狀態：執行失敗");
  expect(text()).toContain("任務判定：部分符合");
  expect(text()).toContain("Sandbox stopped before completion.");
  expect(container.querySelector(`a[href="/runs/${RUN_ID}"]`)).not.toBeNull();
  expect(
    container.querySelector(`a[href="/lab/test-cases/${TEST_CASE_ID}?version=${VERSION}"]`),
  ).not.toBeNull();
});

test("a version with no runs states exact absence and keeps the validation exit", async () => {
  stubVersions();
  await render(() => text().includes("這個版本還沒有試跑紀錄"));

  expect(text()).toContain("這個版本還沒有試跑紀錄");
  expect(
    container.querySelector(`a[href="/lab/test-cases?skill=${SKILL}&version=${VERSION}"]`),
  ).not.toBeNull();
});

test("a run evidence read failure is not presented as an empty history", async () => {
  stubVersions(SKILL_VERSIONS, { status: 503 });
  await render(() => text().includes("暫時無法讀取這個版本的試跑證據"));

  expect(text()).not.toContain("這個版本還沒有試跑紀錄");
});

test("an in-flight version run exposes freshness and refresh", async () => {
  stubVersions(SKILL_VERSIONS, {
    body: { runs: [runItem({ status: "running", finished_at: undefined })] },
  });
  await render(() => text().includes("有試跑還在進行中"));

  expect(container.querySelector("button")?.textContent).toContain("重新整理");
});

test("an empty owner-scoped version list is absence of access, not absence of history", async () => {
  stubVersions({ versions: [] });
  await render(() => text().includes("無法開啟這個版本"));

  expect(text()).toContain("無權檢視");
  expect(text()).toContain("這不代表它沒有版本");
});

test("a retained creation session gives the immutable version a Studio continuation", async () => {
  const session = creationSession();
  const calls = stubVersions(
    SKILL_VERSIONS,
    { body: { runs: [] } },
    {
      enabled: true,
      body: [session],
    },
  );
  await render(() => text().includes("整理採購文件並產生摘要"));

  expect(calls).toContain(`/creation-sessions?version_id=${VERSION}`);
  expect(text()).toContain("Studio 歷程");
  expect(
    container.querySelector(`a[href="/workspace/creations?session=${session.id}"]`),
  ).not.toBeNull();
  expect(container.querySelector(".version-creation-list time")?.getAttribute("datetime")).toBe(
    session.updated_at,
  );
});

test("the immutable version exposes no Studio context while creation is disabled", async () => {
  const calls = stubVersions();
  await render(() => text().includes("PDF Summariser v2"));
  await settleReads();

  expect(text()).not.toContain("Studio 歷程");
  expect(calls.some((call) => call.startsWith("/creation-sessions"))).toBe(false);
});

test("a version without a retained creation session explains the bounded absence", async () => {
  stubVersions(SKILL_VERSIONS, { body: { runs: [] } }, { enabled: true, body: [] });
  await render(() => text().includes("沒有仍可開啟的 Studio 會話"));

  expect(text()).toContain("其他方式建立");
  expect(text()).toContain("超過保存期限");
});

test("a creation-context read failure is not presented as no retained session", async () => {
  stubVersions(SKILL_VERSIONS, { body: { runs: [] } }, { enabled: true, status: 503 });
  await render(() => Boolean(container.querySelector('[role="alert"]')));

  expect(text()).toContain("這個版本的 Studio 歷程");
  expect(text()).not.toContain("沒有仍可開啟的 Studio 會話");
});

async function selectVersionFile() {
  const input = container.querySelector<HTMLInputElement>("#skill-version-file")!;
  Object.defineProperty(input, "files", {
    configurable: true,
    value: [new File(["private bytes"], "private.zip", { type: "application/zip" })],
  });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
}

test("an oversized version zip describes its correction on the file input", async () => {
  stubVersions();
  const previousFetch = globalThis.fetch;
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) =>
    String(input).endsWith("/skills/import/limits")
      ? json(IMPORT_LIMITS)
      : previousFetch(input, init),
  );
  await render(
    () =>
      container.querySelector<HTMLButtonElement>("form.version-upload button")?.disabled === false,
  );
  const file = container.querySelector<HTMLInputElement>("#skill-version-file")!;
  await act(async () => {
    file.focus();
    Object.defineProperty(file, "files", {
      configurable: true,
      value: [new File([new Uint8Array(IMPORT_LIMITS.max_zip_bytes + 1)], "oversized.zip")],
    });
    file.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(file.getAttribute("aria-invalid")).toBe("true");
  expect(file.getAttribute("aria-describedby")).toBe(`version-upload-${SKILL}-oversize`);
  expect(container.querySelector(`#version-upload-${SKILL}-oversize`)?.textContent).toContain(
    "超過 zip 上限",
  );
  expect(container.querySelector<HTMLButtonElement>("form.version-upload button")?.disabled).toBe(
    true,
  );
  await act(async () => {
    Object.defineProperty(file, "files", {
      configurable: true,
      value: [new File(["corrected"], "corrected.zip")],
    });
    file.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(file.getAttribute("aria-invalid")).toBeNull();
  expect(file.getAttribute("aria-describedby")).toBeNull();
  expect(container.querySelector<HTMLButtonElement>("form.version-upload button")?.disabled).toBe(
    false,
  );
  expect(document.activeElement).toBe(file);
});

test.each(["fetching", "paused", "failed"] as const)(
  "a %s version limit reread does not judge a file against cached limits",
  async (state) => {
    stubVersions();
    const previousFetch = globalThis.fetch;
    let refreshing = false;
    let release!: (response: Response) => void;
    const held = new Promise<Response>((resolve) => {
      release = resolve;
    });
    vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
      if (!String(input).endsWith("/skills/import/limits")) return previousFetch(input, init);
      if (!refreshing) return json(IMPORT_LIMITS);
      return state === "failed" ? json({ error: "service unavailable" }, 503) : held;
    });
    await render(
      () =>
        container.querySelector<HTMLButtonElement>("form.version-upload button")?.disabled ===
        false,
    );
    const file = container.querySelector<HTMLInputElement>("#skill-version-file")!;
    await act(async () => {
      Object.defineProperty(file, "files", {
        configurable: true,
        value: [new File([new Uint8Array(IMPORT_LIMITS.max_zip_bytes + 1)], "oversized.zip")],
      });
      file.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(container.textContent).toContain("超過 zip 上限");
    refreshing = true;
    if (state === "paused") onlineManager.setOnline(false);
    const reread = queryClient.invalidateQueries({ queryKey: queryKeys.skills.importLimits });
    try {
      await waitFor(
        () =>
          container.textContent?.includes("上傳限制尚未確認") &&
          (state === "failed"
            ? queryClient.getQueryState(queryKeys.skills.importLimits)?.status === "error"
            : queryClient.getQueryState(queryKeys.skills.importLimits)?.fetchStatus === state),
      );
      expect(container.textContent).not.toContain("超過 zip 上限");
      expect(file.getAttribute("aria-invalid")).toBeNull();
      expect(file.getAttribute("aria-describedby")).toBeNull();
      expect(
        container.querySelector<HTMLButtonElement>("form.version-upload button")?.disabled,
      ).toBe(true);
      expect(container.textContent).toContain("上傳限制尚未確認");
    } finally {
      await act(async () => {
        release(await json(IMPORT_LIMITS));
        await queryClient.cancelQueries();
        onlineManager.setOnline(true);
        await reread;
      });
    }
  },
);

test("a cached different skill receives a fresh upload controller", async () => {
  stubVersions();
  await render(() => container.querySelector("#skill-version-file") !== null);
  await selectVersionFile();
  const nextVersion = "abcdef01-2345-4789-abcd-0123456789ab";
  const nextSkill = {
    ...skillDetail(SKILL_B, "Other tool"),
    version: { ...SKILL_VERSIONS.versions[0], version_id: nextVersion },
  };
  const nextVersions = { versions: [{ ...SKILL_VERSIONS.versions[0], version_id: nextVersion }] };
  queryClient.setQueryData(queryKeys.skills.detail(SKILL_B), nextSkill);
  queryClient.setQueryData(queryKeys.skills.versions(SKILL_B), nextVersions);
  const previousFetch = globalThis.fetch;
  const release: Array<() => void> = [];
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const path = String(input).split("?")[0];
    if (path === `/api/skills/${SKILL_B}` || path === `/skills/${SKILL_B}/versions`)
      return new Promise<Response>((resolve) =>
        release.push(() =>
          resolve(
            new Response(JSON.stringify(path.endsWith("/versions") ? nextVersions : nextSkill), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }),
          ),
        ),
      );
    return previousFetch(input, init);
  });
  try {
    routeSkill = SKILL_B;
    routeVersion = nextVersion;
    await act(async () =>
      root.render(
        <StrictMode>
          <QueryClientProvider client={queryClient}>
            <SkillVersion />
          </QueryClientProvider>
        </StrictMode>,
      ),
    );
    await waitFor(() => text().includes("Other tool v2"));
    expect(container.querySelector<HTMLInputElement>("#skill-version-file")?.files?.length).toBe(0);
  } finally {
    await act(async () => release.forEach((complete) => complete()));
  }
});

test("losing the visible version list discards the local file before access is restored", async () => {
  stubVersions();
  let owned = true;
  const posts: string[] = [];
  const previousFetch = globalThis.fetch;
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    if (String(input).endsWith(`/skills/${SKILL}/versions`)) {
      if (init?.method === "POST") {
        posts.push((init.body as File).name);
        return json(
          {
            skill_id: SKILL,
            version_id: VERSION,
            version_number: 2,
            content_hash: "sha256:bbbb",
            duplicate: true,
            findings: { errors: [], warnings: [], infos: [] },
          },
          201,
        );
      }
      return json(owned ? SKILL_VERSIONS : { versions: [] });
    }
    return previousFetch(input, init);
  });
  await render(() => container.querySelector("#skill-version-file") !== null);
  await selectVersionFile();
  owned = false;
  await act(async () => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.skills.versions(SKILL) });
  });
  await waitFor(() => text().includes("無權檢視"));
  expect(container.querySelector("#skill-version-file")).toBeNull();
  owned = true;
  await act(async () => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.skills.versions(SKILL) });
  });
  await waitFor(() => container.querySelector("#skill-version-file") !== null);
  expect(container.querySelector<HTMLInputElement>("#skill-version-file")?.files?.length).toBe(0);
  await act(async () => {
    container
      .querySelector(".version-upload")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await waitFor(() => queryClient.isMutating() === 0);
  expect(posts).toEqual([]);
});

test("offline skill detail stays in a paused read state until the request resumes", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const calls = stubVersions();
  queryClient.setQueryData(queryKeys.me, ME);
  onlineManager.setOnline(false);

  await render(
    () => queryClient.getQueryState(queryKeys.skills.detail(SKILL))?.fetchStatus === "paused",
  );

  const waiting = "等待連線以讀取這個小工具；恢復連線後會繼續讀取。";
  expect(text()).toContain(waiting);
  expect(container.querySelector("[data-loading] .loading-skeleton")).toBeNull();
  expect(calls.filter((call) => call === `/api/skills/${SKILL}`)).toHaveLength(0);

  await act(async () => onlineManager.setOnline(true));
  await waitFor(
    () =>
      queryClient.getQueryState(queryKeys.skills.detail(SKILL))?.status === "success" &&
      queryClient.getQueryState(queryKeys.skills.versions(SKILL))?.status === "success" &&
      text().includes("PDF Summariser v2") &&
      !text().includes(waiting),
  );
  expect(calls.filter((call) => call === `/api/skills/${SKILL}`)).toHaveLength(1);
  expect(text()).toContain("PDF Summariser");
  expect(text()).not.toContain(waiting);
  expect(requestMethods.every((method) => method === "GET")).toBe(true);
});

test("offline version history reports the paused list and resumes the version read", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const calls = stubVersions();
  queryClient.setQueryData(queryKeys.me, ME);
  queryClient.setQueryData(queryKeys.skills.detail(SKILL), skillDetail(SKILL, "PDF Summariser"));
  onlineManager.setOnline(false);

  await render(
    () => queryClient.getQueryState(queryKeys.skills.versions(SKILL))?.fetchStatus === "paused",
  );

  const waiting = "等待連線以讀取版本脈絡；恢復連線後會繼續讀取。";
  expect(text()).toContain(waiting);
  expect(container.querySelector("[data-loading] .loading-skeleton")).toBeNull();
  expect(calls.filter((call) => call === `/skills/${SKILL}/versions`)).toHaveLength(0);

  await act(async () => onlineManager.setOnline(true));
  await waitFor(
    () =>
      queryClient.getQueryState(queryKeys.skills.versions(SKILL))?.status === "success" &&
      text().includes("PDF Summariser v2") &&
      !text().includes(waiting),
  );
  expect(calls.filter((call) => call === `/skills/${SKILL}/versions`).length).toBeGreaterThan(0);
  expect(text()).toContain("PDF Summariser v2");
  expect(text()).not.toContain(waiting);
  expect(requestMethods.every((method) => method === "GET")).toBe(true);
});

test("offline deliverables show the paused package read and render the returned artifact", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const calls = stubVersions(SKILL_VERSIONS, undefined, undefined, {
    body: { downloads: [downloadArtifact()] },
  });
  queryClient.setQueryData(queryKeys.me, ME);
  queryClient.setQueryData(queryKeys.skills.detail(SKILL), skillDetail(SKILL, "PDF Summariser"));
  queryClient.setQueryData(queryKeys.skills.versions(SKILL), SKILL_VERSIONS);
  onlineManager.setOnline(false);

  await render(
    () => queryClient.getQueryState(queryKeys.packaging.downloads)?.fetchStatus === "paused",
  );
  const waiting = "等待連線以讀取這一版的交付套件；恢復連線後會繼續讀取。";
  expect(text()).toContain(waiting);
  expect(container.querySelector("[data-loading] .loading-skeleton")).toBeNull();
  expect(calls.filter((call) => call === "/downloads")).toHaveLength(0);

  await act(async () => onlineManager.setOnline(true));
  await waitFor(
    () =>
      queryClient.getQueryState(queryKeys.packaging.downloads)?.status === "success" &&
      text().includes("pdf-summariser-v2.zip") &&
      !text().includes(waiting),
  );
  expect(calls.filter((call) => call === "/downloads").length).toBeGreaterThan(0);
  expect(requestMethods.every((method) => method === "GET")).toBe(true);
  expect(text()).not.toContain(waiting);
});

test("offline Studio history reports the paused session read and resumes it", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const sessions = creationSession();
  const calls = stubVersions(SKILL_VERSIONS, undefined, { enabled: true, body: [sessions] });
  queryClient.setQueryData(queryKeys.me, { ...ME, features: { creation_skill: true } });
  queryClient.setQueryData(queryKeys.skills.detail(SKILL), skillDetail(SKILL, "PDF Summariser"));
  queryClient.setQueryData(queryKeys.skills.versions(SKILL), SKILL_VERSIONS);
  onlineManager.setOnline(false);

  await render(
    () =>
      queryClient.getQueryState(queryKeys.creation.sessionsForVersion(VERSION))?.fetchStatus ===
      "paused",
  );
  const waiting = "等待連線以讀取這個版本的 Studio 歷程；恢復連線後會繼續讀取。";
  expect(text()).toContain(waiting);
  expect(container.querySelector("[data-loading] .loading-skeleton")).toBeNull();
  expect(calls.filter((call) => call.startsWith("/creation-sessions?version_id=")).length).toBe(0);

  await act(async () => onlineManager.setOnline(true));
  await waitFor(
    () =>
      queryClient.getQueryState(queryKeys.creation.sessionsForVersion(VERSION))?.status ===
        "success" &&
      container.querySelectorAll(".version-creation-list li").length === 1 &&
      !text().includes(waiting),
  );
  expect(
    calls.filter((call) => call.startsWith("/creation-sessions?version_id=")).length,
  ).toBeGreaterThan(0);
  expect(requestMethods.every((method) => method === "GET")).toBe(true);
  expect(text()).not.toContain(waiting);
});

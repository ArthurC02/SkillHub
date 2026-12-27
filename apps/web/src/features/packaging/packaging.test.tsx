import { StrictMode, act, type ReactNode, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClientProvider, onlineManager } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { queryClient } from "../../core/api/queryClient";
import { queryKeys } from "../../core/api/queryKeys";
import { Downloads } from "./downloads/DownloadsSection";
import { PackagingBlockedReason as PackagingBlockedReasonEnum } from "@skillhub/api-client-ts";
import { PACKAGING_BLOCKED_LABEL, packagingGate } from "./packaging.model";
import { Packaging } from "./build/Packaging.page";
import { SkillVersionPicker } from "../skill/components/SkillVersionPicker";
import { ME, PLUGIN_DOWNLOAD_ARTIFACT, SKILL_B } from "../../testing/fixtures/platform";
import type { DownloadArtifact, PackagingBlockedReason } from "./packaging.service";
import type { SkillDetail } from "../../core/api/types";
import { DEFAULT_WAIT_MS, pollUntil } from "../../testing/poll";
import { SessionNotReadyError } from "../../core/api/client";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  queryClient.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  onlineManager.setOnline(true);
  container.remove();
  vi.unstubAllGlobals();
});

const SKILL = "11111111-1111-1111-1111-111111111111";
const VERSION = "22222222-2222-2222-2222-222222222222";
const OLDER_VERSION = "44444444-4444-4444-4444-444444444444";
const ARTIFACT = "33333333-3333-3333-3333-333333333333";

const VERSIONS = {
  versions: [
    {
      version_id: VERSION,
      version_number: 2,
      content_hash: "sha256:bb",
      created_at: "2026-08-02T00:00:00Z",
    },
    {
      version_id: OLDER_VERSION,
      version_number: 1,
      content_hash: "sha256:aa",
      created_at: "2026-08-01T00:00:00Z",
    },
  ],
};

const searchListeners = new Set<() => void>();
let search: Record<string, string | undefined> = { version: VERSION };

function setSearch(next: Record<string, string | undefined>) {
  search = next;
  for (const listener of searchListeners) listener();
}

beforeEach(() => setSearch({ version: VERSION }));

vi.mock("@tanstack/react-router", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    Link: ({
      to,
      params,
      search,
      hash,
      children,
      ref,
      tabIndex,
      target,
      rel,
    }: {
      to: string;
      params?: Record<string, string>;
      search?: Record<string, string | undefined>;
      children?: unknown;
      hash?: string;
    } & ComponentProps<"a">) => {
      const path = Object.entries(params ?? {}).reduce(
        (acc, [k, v]) => acc.replace(`$${k}`, v),
        to,
      );
      const query = new URLSearchParams();
      Object.entries(search ?? {}).forEach(([key, value]) => {
        if (value !== undefined) query.set(key, value);
      });
      return (
        <a
          ref={ref}
          tabIndex={tabIndex}
          target={target}
          rel={rel}
          href={`${path}${query.size ? `?${query}` : ""}${hash ? `#${hash}` : ""}`}
        >
          {children as never}
        </a>
      );
    },
    useParams: () => ({ skillId: SKILL }),
    useSearch: () =>
      useSyncExternalStore(
        (listener: () => void) => {
          searchListeners.add(listener);
          return () => searchListeners.delete(listener);
        },
        () => search,
      ),
    useNavigate: () => (options: { search?: unknown }) => {
      const next =
        typeof options.search === "function"
          ? (options.search as (prev: typeof search) => typeof search)(search)
          : (options.search as typeof search);
      setSearch({ ...next });
      return Promise.resolve();
    },
  };
});

const skill = {
  skill_id: SKILL,
  name: "CSV 清理",
  summary: "整理 CSV。",
  scope: "private",
  tier: { value: "indexed", label: "已索引", note: "" },
  enrichment: { status: "pending", note: "" },
  limitations: [],
  version: {
    version_id: VERSION,
    version_number: 2,
    content_hash: "sha256:aa",
    created_at: "2026-08-01T00:00:00Z",
  },
  license: { status: { value: "declared", label: "已宣告", note: "" } },
  redistribution: { value: "allowed", label: "可再散布", note: "MIT。" },
  derivation: { is_fork: false, label: "衍生關係", note: "" },
  risk: {
    scan_status: "scanned",
    counts: { errors: 0, warnings: 0, infos: 0 },
    highlights: [],
    info_counts: {},
    disclosures: [],
    note: "",
  },
  compatibility: {
    spec_validation: { value: "passed", label: "通過", note: "" },
    capability: { value: "unverified", label: "未驗證", note: "" },
    runtime: { value: "unverified", label: "未驗證", note: "" },
    note: "",
  },
};

const targets = {
  targets: [
    {
      id: "standard",
      kind: "standard_package",
      version: "1.0.0",
      display_name: "標準 Agent 小工具套件",
      support_status: "unverified",
      verification_steps: [
        "解壓縮套件。SKILL.md 必須位於壓縮檔的根層。（原文：Unzip the package. SKILL.md must be at the root of the archive.）",
      ],
      notes: [
        "任何符合規格的 Agent 都可以試，Skill Hub 沒有在你的 Agent 上試過。（原文：Any spec-compliant agent may try it; Skill Hub has not tried it on yours.）",
      ],
      env_vars: [],
    },
    {
      id: "claude-code",
      kind: "profile",
      version: "1.0.0",
      display_name: "Claude Code",
      install_location: "~/.claude/skills/<name>/ (user)",
      support_status: "unverified",
      verification_prompt: "/skills",
      notes: [],
      env_vars: [],
    },
    {
      id: "claude-agent-sdk",
      kind: "profile",
      version: "1.0.0",
      display_name: "Claude Agent SDK",
      install_location: ".claude/skills/<name>/ (working directory)",
      support_status: "verified",
      verification_prompt: "List the skills you can use.",
      verification_steps: [
        "把 cwd 設成放著 .claude/skills/ 的那個目錄。（原文：Set cwd to the directory holding .claude/skills/.）",
      ],
      notes: [],
      env_vars: [
        {
          name: "ANTHROPIC_API_KEY",
          required: true,
          description:
            "SDK 從你自己的環境讀取這個金鑰。（原文：The SDK reads the key from your own environment.）",
          example: "<your own key>",
        },
      ],
    },
  ],
};

const emptyValidation = { blocked: false, errors: [], warnings: [], infos: [] };

const EXCLUDED_TEST_CASE = {
  test_case_id: "tc1",
  name: "我上傳的資料",
  reason: "user_uploaded_dataset",
  label: "含你上傳的資料集",
  note: "你上傳的資料不能隨套件散布（授權未定），這個測試題因此不打包。",
};

const artifact: DownloadArtifact = {
  artifact_id: ARTIFACT,
  skill_id: SKILL,
  skill_version_id: VERSION,
  target: "standard",
  file_name: "csv-cleanup-v2.zip",
  size_bytes: 4096,
  content_hash: "sha256:bbbb",
  manifest_hash: "sha256:cccc",
  status: "available",
  servable: true,
  serve_state: { value: "available", label: "可下載", note: "" },
  version_number: 2,
  latest_version_number: 2,
  version_state: { value: "current", label: "v2（最新）", note: "" },
  expires_at: "2099-01-01T00:00:00Z",
  created_at: "2026-08-17T00:00:00Z",
  download_count: 1,
  includes_test_cases: false,
  packager_version: "1.0.0",
};

function json(body: unknown, status = 200) {
  return Promise.resolve(
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }),
  );
}

function stubPlatform(
  options: {
    blocked?: boolean;
    duplicate?: boolean;
    retentionDays?: number | "absent";
    excludedFiles?: {
      path: string;
      reason: string;
      label: string;
      note: string;
    }[];
    excludedTestCases?: {
      test_case_id: string;
      name: string;
      reason: string;
      label: string;
      note: string;
    }[];
    skill?: typeof skill;
    versions?: typeof VERSIONS;
  } = {},
) {
  const retention = options.retentionDays === "absent" ? undefined : (options.retentionDays ?? 23);
  const calls: string[] = [];
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    if (url.endsWith("/me")) return json(ME);
    if (url.endsWith("/versions")) return json(options.versions ?? VERSIONS);
    if (url.includes("/packaging/targets")) return json(targets);
    if (url.includes("/packaging/preview")) {
      return json(
        options.blocked
          ? {
              target: "standard",
              allowed: false,
              blocked_reason: "license_unknown",
              blocked_message: "沒有人確認過這個小工具可不可以再散布，未確認的授權視同不允許",
              validation: emptyValidation,
              dependencies: [],
              included_test_cases: [],
              excluded_test_cases: options.excludedTestCases ?? [EXCLUDED_TEST_CASE],
              excluded_files: options.excludedFiles ?? [],
              retention_days: retention,
            }
          : {
              target: "standard",
              allowed: true,
              validation: {
                blocked: false,
                errors: [],
                warnings: [
                  { code: "frontmatter.long_description", message: "description is long" },
                ],
                infos: [],
              },
              dependencies: [
                "SKILL.md: package evidences 2 third-party dependencies: pandas, openpyxl",
                "pandas",
                "openpyxl",
              ],
              included_test_cases: [],
              excluded_test_cases: [],
              excluded_files: options.excludedFiles ?? [],
              retention_days: retention,
            },
      );
    }
    if (url.includes("/packaging") && init?.method === "POST") {
      const request = JSON.parse(String(init.body));
      return json(
        {
          ...artifact,
          target: request.target,
          includes_test_cases: request.include_test_cases,
          duplicate: options.duplicate === true,
        },
        201,
      );
    }
    if (url.includes(`/api/skills/${SKILL}`)) return json(options.skill ?? skill);
    return json({ error: "not found" }, 404);
  });
  return calls;
}

function trackPlatformRequests() {
  stubPlatform();
  const requests: { method: string; url: string }[] = [];
  const respond = globalThis.fetch;
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push({ method: init?.method ?? "GET", url: String(input) });
    return respond(input, init);
  });
  return requests;
}

function cachePackagingContext() {
  queryClient.setQueryData(queryKeys.me, ME);
  queryClient.setQueryData(queryKeys.skills.embedded(SKILL), skill as unknown as SkillDetail);
  queryClient.setQueryData(queryKeys.skills.versions(SKILL), VERSIONS);
}

async function render(node: ReactNode, settled: () => boolean) {
  await act(async () => {
    root = createRoot(container);
    root.render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>{node}</QueryClientProvider>
      </StrictMode>,
    );
  });
  await waitFor(settled);
}

function waitFor(done: () => boolean, timeoutMs = DEFAULT_WAIT_MS) {
  return pollUntil(done, () => container.textContent, timeoutMs, { flushBeforeFirstCheck: true });
}

function button(text: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll("button")).find((b) =>
    (b.textContent ?? "").includes(text),
  );
}

const text = () => container.textContent ?? "";

function occurrences(needle: string): number {
  return text().split(needle).length - 1;
}

test("a cold packaging target read waits offline and resumes when online", async () => {
  const requests = trackPlatformRequests();
  cachePackagingContext();
  await act(async () => onlineManager.setOnline(false));

  try {
    await render(<Packaging />, () =>
      text().includes("等待連線以讀取打包目標；恢復連線後會繼續讀取。"),
    );

    const targetState = queryClient.getQueryState(queryKeys.packaging.targets);
    expect(targetState?.fetchStatus).toBe("paused");
    expect(container.querySelector('input[name="packaging-target"]')).toBeNull();
    expect(
      queryClient.getQueryState(queryKeys.packaging.preview(SKILL, VERSION, "", false))
        ?.fetchStatus,
    ).toBe("idle");
    expect(text()).not.toContain("計算這些設定會產生什麼");
    expect(button("建立下載套件")?.disabled).toBe(true);
    expect(requests.filter((request) => request.url.includes("/packaging/targets"))).toHaveLength(
      0,
    );
    expect(requests.filter((request) => request.url.includes("/packaging/preview"))).toHaveLength(
      0,
    );

    await act(async () => onlineManager.setOnline(true));
    await waitFor(
      () =>
        queryClient.getQueryState(queryKeys.packaging.targets)?.fetchStatus === "idle" &&
        text().includes("標準 Agent 小工具套件"),
    );
    const targetInput = container.querySelector<HTMLInputElement>('input[name="packaging-target"]');
    expect(targetInput).not.toBeNull();
    await act(async () => targetInput?.click());
    const previewKey = queryKeys.packaging.preview(SKILL, VERSION, "standard", false);
    await waitFor(
      () =>
        queryClient.getQueryState(previewKey)?.fetchStatus === "idle" &&
        queryClient.getQueryState(previewKey)?.status === "success" &&
        text().includes("這些設定可以打包。"),
    );
    expect(button("建立下載套件")?.disabled).toBe(false);
    expect(text()).not.toContain("等待連線以讀取打包目標；恢復連線後會繼續讀取。");
    expect(requests.filter((request) => request.url.includes("/packaging/targets"))).toHaveLength(
      1,
    );
    expect(requests.filter((request) => request.url.includes("/packaging/preview"))).toHaveLength(
      1,
    );
    expect(requests.some((request) => request.method !== "GET")).toBe(false);
  } finally {
    await act(async () => onlineManager.setOnline(true));
  }
});

test("a paused cached target refresh hides the old preview and disables building", async () => {
  const requests = trackPlatformRequests();
  await render(<Packaging />, () => text().includes("這些設定可以打包。"));
  const targetInput = container.querySelector<HTMLInputElement>('input[name="packaging-target"]');
  expect(targetInput).not.toBeNull();
  await act(async () => targetInput?.click());
  const previewKey = queryKeys.packaging.preview(SKILL, VERSION, "standard", false);
  await waitFor(() => queryClient.getQueryState(previewKey)?.status === "success");
  expect(button("建立下載套件")?.disabled).toBe(false);
  expect(text()).toContain("保留期限");

  try {
    await act(async () => onlineManager.setOnline(false));
    await act(async () => {
      void queryClient.refetchQueries({ queryKey: queryKeys.packaging.targets, type: "active" });
    });
    await waitFor(
      () => queryClient.getQueryState(queryKeys.packaging.targets)?.fetchStatus === "paused",
    );
    await waitFor(() => text().includes("等待連線…"));

    expect(button("建立下載套件")?.disabled).toBe(true);
    expect(targetInput?.disabled).toBe(true);
    expect(text()).not.toContain("這些設定可以打包。");
    expect(text()).not.toContain("保留期限");
    expect(requests.filter((request) => request.url.includes("/packaging/targets"))).toHaveLength(
      1,
    );
    expect(requests.some((request) => request.method !== "GET")).toBe(false);

    await act(async () => onlineManager.setOnline(true));
    await waitFor(
      () =>
        queryClient.getQueryState(queryKeys.packaging.targets)?.fetchStatus === "idle" &&
        queryClient.getQueryState(previewKey)?.status === "success" &&
        text().includes("這些設定可以打包。"),
    );
    expect(targetInput?.disabled).toBe(false);
    expect(button("建立下載套件")?.disabled).toBe(false);
    expect(text()).not.toContain("等待連線以重新確認打包目標，暫時不能更換目標。");
    expect(requests.filter((request) => request.url.includes("/packaging/targets"))).toHaveLength(
      2,
    );
    expect(requests.some((request) => request.method !== "GET")).toBe(false);
  } finally {
    await act(async () => onlineManager.setOnline(true));
  }
});

test("a paused cached preview hides its report and retention until it is confirmed again", async () => {
  const requests = trackPlatformRequests();
  await render(<Packaging />, () => text().includes("這些設定可以打包。"));
  const targetInput = container.querySelector<HTMLInputElement>('input[name="packaging-target"]');
  expect(targetInput).not.toBeNull();
  await act(async () => targetInput?.click());
  const previewKey = queryKeys.packaging.preview(SKILL, VERSION, "standard", false);
  await waitFor(() => queryClient.getQueryState(previewKey)?.status === "success");
  expect(text()).toContain("保留期限");

  try {
    await act(async () => onlineManager.setOnline(false));
    await act(async () => {
      void queryClient.refetchQueries({ queryKey: previewKey, type: "active" });
    });
    await waitFor(() => queryClient.getQueryState(previewKey)?.fetchStatus === "paused");
    await waitFor(() => text().includes("等待連線以重新確認打包預覽，暫時不能建立套件。"));

    expect(queryClient.getQueryState(queryKeys.packaging.targets)?.fetchStatus).toBe("idle");
    expect(button("建立下載套件")?.disabled).toBe(true);
    expect(text()).not.toContain("這些設定可以打包。");
    expect(text()).not.toContain("保留期限");
    expect(requests.filter((request) => request.url.includes("/packaging/preview"))).toHaveLength(
      1,
    );
    expect(requests.some((request) => request.method !== "GET")).toBe(false);

    await act(async () => onlineManager.setOnline(true));
    await waitFor(
      () =>
        queryClient.getQueryState(previewKey)?.fetchStatus === "idle" &&
        text().includes("這些設定可以打包。"),
    );
    expect(button("建立下載套件")?.disabled).toBe(false);
    expect(text()).not.toContain("等待連線以重新確認打包預覽，暫時不能建立套件。");
    expect(text()).toContain("保留期限");
    expect(requests.filter((request) => request.url.includes("/packaging/preview"))).toHaveLength(
      2,
    );
    expect(requests.some((request) => request.method !== "GET")).toBe(false);
  } finally {
    await act(async () => onlineManager.setOnline(true));
  }
});

test("only `allowed` opens the packaging entry, and unknown is refused like blocked", () => {
  const detail = (over: Partial<SkillDetail>) => ({
    ...(skill as unknown as SkillDetail),
    ...over,
  });

  expect(packagingGate(detail({}))).toBeNull();
  expect(
    packagingGate(detail({ redistribution: { value: "self_supplied", label: "", note: "" } })),
  ).toBeNull();
  expect(
    packagingGate(detail({ redistribution: { value: "generated", label: "", note: "" } })),
  ).toBeNull();
  expect(packagingGate(detail({ redistribution: { value: "blocked", label: "", note: "" } }))).toBe(
    "not_redistributable",
  );
  expect(packagingGate(detail({ redistribution: { value: "unknown", label: "", note: "" } }))).toBe(
    "license_unknown",
  );
  expect(packagingGate(detail({ redistribution: { value: "maybe", label: "", note: "" } }))).toBe(
    "license_unknown",
  );
  expect(
    packagingGate(detail({ access_restriction: { reason: "license-review", note: "" } })),
  ).toBe("license_hold");
  expect(packagingGate(detail({ redistribution: undefined }))).toBe("license_unknown");
});

test("every refusal the contract can send has a sentence on this page", () => {
  const reasons = Object.values(PackagingBlockedReasonEnum);
  expect(reasons.length).toBeGreaterThanOrEqual(6);
  for (const value of reasons) {
    const label = PACKAGING_BLOCKED_LABEL[value as PackagingBlockedReason];
    expect(label, `no sentence for blocked_reason ${value}`).toMatch(/[一-鿿]/);
  }
});

test("the workbench links back to the exact version context", async () => {
  stubPlatform();
  await render(<Packaging />, () =>
    Boolean(
      container.querySelector(
        'nav[aria-label="這個小工具的工作台"] a[href*="/skills/11111111-1111-1111-1111-111111111111/versions/22222222-2222-2222-2222-222222222222"]',
      ),
    ),
  );

  expect(
    container.querySelector('nav[aria-label="這個小工具的工作台"] button[disabled]'),
  ).toBeNull();
});

test("the package screen never turns its version context back into a package tab", async () => {
  stubPlatform({ versions: { versions: [] } });
  await render(<Packaging />, () => text().includes("小工具套件"));

  const nav = container.querySelector('nav[aria-label="這個小工具的工作台"]')!;
  expect(nav.querySelector('a[href*="/package"]')).toBeNull();
  expect(nav.querySelector('a[href*="/versions/"]')?.textContent).toBe("版本與發佈");
});

test("PACK-002 the post-install check is on the page, not only inside the package", async () => {
  stubPlatform();
  await render(<Packaging />, () => text().includes("標準 Agent 小工具套件"));

  expect(text()).toContain("SKILL.md must be at the root of the archive");
  expect(text()).toContain("List the skills you can use.");
  expect(text()).toContain("裝好之後怎麼確認");
  expect(text()).toContain("隨套件內的 INSTALL.md 一起下載");
});

test("PACK-002 an unverified target says so and does not promise the package installs", async () => {
  stubPlatform();
  await render(<Packaging />, () => text().includes("標準 Agent 小工具套件"));

  expect(text()).toContain("未驗證");
  expect(text()).toContain("沒有把套件裝進這個目標跑過");
  expect(text()).toContain("已驗證");
});

test("PACK-001 a blocked preview names which lock closed and refuses to offer the build", async () => {
  stubPlatform({ blocked: true });
  await render(<Packaging />, () => text().includes("不能打包："));

  expect(text()).toContain("license_unknown");
  expect(text()).toContain("沒有人確認過這個小工具可不可以再散布，未確認的授權視同不允許");
  expect(text()).toContain("授權未知一律當成不可散布處理");
  expect(button("建立下載套件")?.disabled).toBe(true);
  expect(text()).toContain("我上傳的資料");
});

test("丙-154① 不會進包的 Test Case 印 label/note，不印機器碼 reason", async () => {
  stubPlatform({
    blocked: true,
    excludedTestCases: [
      {
        test_case_id: "tc2",
        name: "我的 CSV 清理測試",
        reason: "not_curated",
        label: "未經策展",
        note: "只有平台策展的測試題會隨套件散布，你自己的測試題留在工作區。",
      },
    ],
  });
  await render(<Packaging />, () => text().includes("不能打包："));

  expect(text()).toContain("未經策展");
  expect(text()).not.toContain("not_curated");
});

test("PACK-001 warnings are shown even when packaging is allowed", async () => {
  stubPlatform();
  await render(<Packaging />, () => text().includes("這些設定可以打包"));

  expect(text()).toContain("description is long");
  expect(button("建立下載套件")?.disabled).toBe(false);
});

test("PACK-001 an identical package answers 已有相同套件 rather than pretending to build a second", async () => {
  stubPlatform({ duplicate: true });
  await render(<Packaging />, () => text().includes("這些設定可以打包"));
  await act(async () => button("建立下載套件")?.click());
  await waitFor(() => text().includes("已有相同套件"));

  expect(text()).toContain("不是第二份");
  const href = Array.from(container.querySelectorAll("a"))
    .map((a) => a.getAttribute("href") ?? "")
    .find((h) => h.includes("/downloads/"));
  expect(href).toContain(`/downloads/${ARTIFACT}/content`);
});

test("a created package continues from the exact artifact and immutable version", async () => {
  stubPlatform();
  await render(<Packaging />, () => text().includes("這些設定可以打包"));
  await act(async () => button("建立下載套件")?.click());
  await waitFor(() => text().includes("套件已建立"));

  const signature = Array.from(container.querySelectorAll("strong")).find(
    (element) => element.textContent === "平台不為套件加上數位簽章，也不驗簽。",
  );
  expect(signature).toBeDefined();
  expect(signature!.closest("details")).toBeNull();

  const links = Array.from(container.querySelectorAll("a"));
  expect(
    links.find((link) => link.textContent?.includes("回到這一版，繼續發佈"))?.getAttribute("href"),
  ).toBe(`/skills/${SKILL}/versions/${VERSION}`);
  expect(
    links.find((link) => link.textContent?.includes("在交付紀錄查看這一份"))?.getAttribute("href"),
  ).toBe(`/workspace/downloads?artifact=${ARTIFACT}`);
});

test("a quarantined receipt offers its record without promising a direct download", async () => {
  stubBuild(ME, () =>
    json(
      {
        ...artifact,
        duplicate: false,
        status: "quarantined",
        servable: false,
        serve_state: { value: "quarantined", label: "掃描中", note: "掃描完成前不提供下載。" },
      },
      201,
    ),
  );
  await render(<Packaging />, () => text().includes("這些設定可以打包"));
  await act(async () => button("建立下載套件")?.click());
  await waitFor(() => text().includes("套件已建立"));
  expect(container.querySelector(`a[href="/downloads/${ARTIFACT}/content"]`)).toBeNull();
  expect(
    container.querySelector(`a[href="/workspace/downloads?artifact=${ARTIFACT}"]`)?.textContent,
  ).toBe("在交付紀錄查看這一份");
  expect(text()).toContain("掃描中；目前不能下載。");
});

test("changing the draft version labels the previous receipt and retains its submitted version link", async () => {
  stubPlatform();
  await render(<Packaging />, () => text().includes("這些設定可以打包"));
  await act(async () => button("建立下載套件")?.click());
  await waitFor(() => text().includes("套件已建立"));
  await act(async () => setSearch({ version: OLDER_VERSION }));
  await waitFor(
    () =>
      container.querySelector<HTMLSelectElement>('select[id^="skill-version-"]')?.value ===
      OLDER_VERSION,
  );
  expect(text()).toContain("這是上次提交的結果");
  const continuation = Array.from(container.querySelectorAll("a")).find(
    (link) => link.textContent === "回到這一版，繼續發佈",
  );
  expect(continuation?.getAttribute("href")).toBe(`/skills/${SKILL}/versions/${VERSION}`);
  expect(container.querySelector(`a[href="/downloads/${ARTIFACT}/content"]`)).not.toBeNull();
});

test("DESIGN-012 the three compatibility axes are on the packaging page and stay apart", async () => {
  stubPlatform();
  await render(<Packaging />, () => text().includes("這個版本的相容性"));

  expect(text()).toContain("規格驗證：通過");
  expect(text()).toContain("能力相容：未驗證");
  expect(text()).toContain("執行環境相容：未驗證");
  expect(text()).not.toContain("實測相容");
  expect(text()).toContain("「規格驗證通過」不等於「裝得起來」");
});

function elementSaying(needle: string): Element {
  const holders = Array.from(container.querySelectorAll("h1,h2,h3,p,li,span,code,strong,a")).filter(
    (el) => (el.textContent ?? "").includes(needle) && el.children.length < 4,
  );
  const innermost = holders.filter(
    (el) => !holders.some((other) => other !== el && el.contains(other)),
  );
  expect(
    innermost,
    `「${needle}」要剛好一個元素在說——0 個是這一句消失了，不只是被折起來；多個是這句話太泛、可能量錯元素`,
  ).toHaveLength(1);
  return innermost[0]!;
}

const SKILL_WITH_DETAILS = {
  ...skill,
  license: {
    ...skill.license,
    expression: "MIT",
    source: "repo-license-file",
    source_note: "來自 repo 根目錄的 LICENSE。",
  },
  risk: {
    scan_status: "scanned",
    counts: { errors: 1, warnings: 2, infos: 5 },
    highlights: [
      { severity: "error", code: "embedded-script", message: "SKILL.md 內含可執行程式碼區塊。" },
    ],
    info_counts: { "external-url": 5 },
    disclosures: [{ code: "script-file", label: "含可執行 Script 檔案", note: "細項備註。" }],
    note: "以上為靜態掃描結果。",
  },
  compatibility: {
    spec_validation: { value: "passed", label: "通過", note: "" },
    capability: { value: "activated", label: "已啟用", note: "" },
    runtime: {
      value: "transpiled",
      label: "腳本未執行,由模型轉譯",
      note: "套件宣告的 Runtime 這個映像沒有,而觀察到的結果來自模型重寫程式碼、不是執行它。",
    },
    runtime_image: "ghcr.io/skillhub/runtime:2026.08-3",
    measured_at: "2026-08-10T00:00:00Z",
    note: "以上為單次沙箱實測。",
  },
} as unknown as typeof skill;

test("04 R-42(c)③ 風險與 License：判定行與最高嚴重度留在外面，逐項細節折進 <details>", async () => {
  stubPlatform({ skill: SKILL_WITH_DETAILS });
  await render(<Packaging />, () => text().includes("小工具套件"));

  for (const verdict of ["有 8 項風險，最高為錯誤。", "可再散布", "已宣告"]) {
    expect(
      elementSaying(verdict).closest("details"),
      `「${verdict}」是判定行，不准折進 <details>`,
    ).toBeNull();
  }

  for (const detail of [
    "SKILL.md 內含可執行程式碼區塊。",
    "含可執行 Script 檔案",
    "來自 repo 根目錄的 LICENSE。",
  ]) {
    expect(
      elementSaying(detail).closest("details"),
      `「${detail}」是細項，應該折進 <details> 裡`,
    ).not.toBeNull();
  }
});

test("風險判定行：只有警告時說最高為警告，只有提示時說最高為提示", async () => {
  stubPlatform({
    skill: {
      ...skill,
      risk: { ...skill.risk, counts: { errors: 0, warnings: 2, infos: 0 } },
    },
  });
  await render(<Packaging />, () => text().includes("小工具套件"));

  expect(text()).toContain("有 2 項風險，最高為警告。");
});

test("風險判定行：只有提示時說最高為提示", async () => {
  stubPlatform({
    skill: {
      ...skill,
      risk: { ...skill.risk, counts: { errors: 0, warnings: 0, infos: 3 } },
    },
  });
  await render(<Packaging />, () => text().includes("小工具套件"));

  expect(text()).toContain("有 3 項風險，最高為提示。");
});

test("乾淨掃描時，判定行帶「這不等於安全」的但書，且全頁只出現這一句", async () => {
  stubPlatform();
  await render(<Packaging />, () => text().includes("小工具套件"));

  expect(occurrences("這不等於安全")).toBe(1);
  expect(elementSaying("這不等於安全").closest("details")).toBeNull();
});

test("有風險時，判定行只說風險數與最高嚴重度，不帶乾淨掃描的那句但書", async () => {
  stubPlatform({
    skill: {
      ...skill,
      risk: { ...skill.risk, counts: { errors: 0, warnings: 2, infos: 0 } },
    },
  });
  await render(<Packaging />, () => text().includes("小工具套件"));

  expect(elementSaying("有 2 項風險，最高為警告。").textContent).not.toContain("這不等於安全");
});

test("04 R-42(c)③ 相容性：三軸的驗證狀態留在外面，逐軸備註與實測環境折進 <details>", async () => {
  stubPlatform({ skill: SKILL_WITH_DETAILS });
  await render(<Packaging />, () => text().includes("這個版本的相容性"));

  const verdict = "規格驗證：通過／能力相容：已啟用／執行環境相容：腳本未執行,由模型轉譯";
  expect(
    elementSaying(verdict).closest("details"),
    `「${verdict}」是驗證狀態，不准折進 <details>`,
  ).toBeNull();

  for (const detail of [
    "套件宣告的 Runtime 這個映像沒有",
    "ghcr.io/skillhub/runtime:2026.08-3",
    "以上為單次沙箱實測。",
  ]) {
    expect(
      elementSaying(detail).closest("details"),
      `「${detail}」是相容性細項，應該折進 <details> 裡`,
    ).not.toBeNull();
  }
});

test("PACK-002 環境變數需求 is on the target, and 「不需要」 is stated rather than left blank", async () => {
  stubPlatform();
  await render(<Packaging />, () => text().includes("標準 Agent 小工具套件"));

  expect(text()).toContain("這個目標不需要任何環境變數");
  expect(text()).toContain("ANTHROPIC_API_KEY");
  expect(text()).toContain("（必要）");
  expect(text()).toContain("套件裡不會有任何金鑰");
});

test("PACK-002 打包器拿掉的檔案要說出來，空與非空是兩個答案", async () => {
  stubPlatform({
    excludedFiles: [
      {
        path: "node_modules/",
        reason: "excluded_dir",
        label: "依目錄規則排除",
        note: "打包器不收 node_modules/。",
      },
    ],
  });
  await render(<Packaging />, () => text().includes("打包器拿掉的檔案"));

  expect(text()).toContain("node_modules/");
  expect(text()).toContain("依目錄規則排除");
  expect(text()).toContain("打包器不收 node_modules/。");
  expect(text()).not.toContain("沒有檔案被排除");

  await act(async () => root?.unmount());
  container.innerHTML = "";
  queryClient.clear();

  stubPlatform();
  await render(<Packaging />, () => text().includes("打包器拿掉的檔案"));
  expect(text()).toContain("沒有檔案被排除，這一份帶走的就是版本裡的全部內容");
});

test("PACK-001 放行的時候也要說出授權判定，不是只在拒絕時才談", async () => {
  stubPlatform();
  await render(<Packaging />, () => text().includes("小工具套件"));

  expect(text()).toContain("可再散布");
  expect(text()).toContain("已宣告");
});

test("PACK-002 依賴需求 shows the same lines the package's INSTALL.md will carry", async () => {
  stubPlatform();
  await render(<Packaging />, () => text().includes("依賴需求"));

  expect(text()).toContain("pandas");
  expect(text()).toContain("openpyxl");
  expect(text()).toContain("Skill Hub 不會替你安裝這些");
  expect(text()).toContain("隨套件內的 INSTALL.md 一起下載");
});

test("PACK-002 an empty dependency list means two different things and is never printed as one", async () => {
  stubPlatform({ blocked: true });
  await render(<Packaging />, () => text().includes("依賴需求"));

  expect(text()).toContain("還沒有讀到套件內容");
  expect(text()).not.toContain("沒有宣告依賴檔");
});

test("PACK-011 保留期限 is the server's number and it arrives before the build button", async () => {
  stubPlatform({ retentionDays: 23 });
  await render(<Packaging />, () => text().includes("這些設定可以打包"));

  expect(text()).toContain("保留期限");
  expect(text()).toContain("23 天");

  const notice = Array.from(container.querySelectorAll("p")).find((p) =>
    (p.textContent ?? "").includes("保留期限"),
  )!;
  expect(notice).toBeTruthy();
  expect(
    notice.compareDocumentPosition(button("建立下載套件")!) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();

  expect(text()).toContain("打包是冪等的");
});

test("PACK-011 a retention under one day says 不到 1 天 rather than 0 天", async () => {
  stubPlatform({ retentionDays: 0 });
  await render(<Packaging />, () => text().includes("這些設定可以打包"));

  expect(text()).toContain("不到 1 天");
  expect(text()).not.toContain("0 天");
});

test("PACK-011 a preview with no retention_days admits it instead of writing 保留 undefined 天", async () => {
  stubPlatform({ retentionDays: "absent" });
  await render(<Packaging />, () => text().includes("這些設定可以打包"));

  expect(text()).toContain("沒有回答打包產物會保留多久");
  expect(text()).not.toContain("undefined");
  expect(text()).not.toContain("保留期限");
});

test("WS-004 an expired package stays in the list, says it expired, and offers no bytes", async () => {
  vi.stubGlobal("fetch", () =>
    json({
      downloads: [
        {
          ...artifact,
          artifact_id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
          servable: false,
          serve_state: {
            value: "expired",
            label: "已過期,不再提供下載",
            note: "檔案已刪除,這筆紀錄保留。",
          },
          expires_at: "2099-01-01T00:00:00Z",
        },
        artifact,
      ],
    }),
  );
  await render(<Downloads />, () => text().includes("csv-cleanup-v2.zip"));

  expect(text()).toContain("已過期");
  expect(text()).toContain("到期，不再提供下載，這筆紀錄保留");
  expect(container.querySelector(".download-item")?.textContent).not.toContain("檔案已刪除");
  expect(occurrences("到期紀錄仍保留")).toBe(1);
  const links = Array.from(container.querySelectorAll("a")).filter((a) =>
    (a.getAttribute("href") ?? "").includes("/content"),
  );
  expect(links).toHaveLength(1);
});

test.each([
  ["standard", false, "標準套件"],
  ["claude-code", false, "安裝設定（claude-code）"],
  ["claude-agent-sdk", false, "安裝設定（claude-agent-sdk）"],
  ["future-target", false, "future-target"],
  ["constructor", false, "constructor"],
  ["standard", true, "組合小工具（Plugin）"],
] as const)(
  "a %s artifact with Plugin %s has the readable kind %s",
  async (target, plugin, label) => {
    vi.stubGlobal("fetch", () =>
      json({ downloads: [{ ...(plugin ? PLUGIN_DOWNLOAD_ARTIFACT : artifact), target }] }),
    );
    await render(<Downloads />, () => container.querySelectorAll(".download-item").length === 1);
    expect(container.querySelector(".download-item .badge")?.textContent).toBe(label);
  },
);

test("readable artifact kinds keep the exact target identifier in advanced information", async () => {
  vi.stubGlobal("fetch", () => json({ downloads: [PLUGIN_DOWNLOAD_ARTIFACT] }));
  await render(<Downloads />, () => container.querySelectorAll(".download-item").length === 1);
  const target = Array.from(container.querySelectorAll(".download-item details li")).find((item) =>
    item.textContent?.includes("打包目標識別碼：standard"),
  );
  expect(target).toBeDefined();
  expect(target!.closest("details")).not.toBeNull();
});

test("a Plugin download explains its members without promising a whole-package installation file", async () => {
  vi.stubGlobal("fetch", () => json({ downloads: [PLUGIN_DOWNLOAD_ARTIFACT] }));
  await render(<Downloads />, () => container.querySelectorAll(".download-item").length === 1);
  expect(text()).toContain("成員位於 skills/");
  expect(text()).toContain("沒有整包的 INSTALL.md");
  expect(text()).not.toContain("單一小工具：依套件內的 INSTALL.md 安裝");
});

test("mixed downloads explain both installation paths once without hiding their trust limits", async () => {
  vi.stubGlobal("fetch", () =>
    json({
      downloads: [
        artifact,
        PLUGIN_DOWNLOAD_ARTIFACT,
        { ...PLUGIN_DOWNLOAD_ARTIFACT, artifact_id: "66666666-6666-4666-8666-666666666666" },
      ],
    }),
  );
  await render(<Downloads />, () => container.querySelectorAll(".download-item").length === 3);
  expect(occurrences("單一小工具：依套件內的 INSTALL.md 安裝")).toBe(1);
  expect(occurrences("成員位於 skills/")).toBe(1);
  const trust = Array.from(container.querySelectorAll("strong")).find((element) =>
    element.textContent?.includes("平台不為套件加上數位簽章，也不驗簽"),
  );
  expect(trust).toBeDefined();
  expect(trust!.closest("details")).toBeNull();
  expect(text()).not.toContain("隨時可以");
});

for (const [state, offered] of [
  ["expired", true],
  ["lost", true],
  ["purged", true],
  ["rejected", true],
  ["quarantined", false],
] as const) {
  test(`a ${state} package ${offered ? "offers" : "does not offer"} packaging the same version again`, async () => {
    vi.stubGlobal("fetch", () =>
      json({
        downloads: [
          {
            ...artifact,
            artifact_id: ARTIFACT,
            servable: false,
            serve_state: { value: state, label: `${state} label`, note: "這一份不再提供。" },
          },
        ],
      }),
    );
    await render(<Downloads />, () => text().includes(`${state} label`));

    const again = Array.from(container.querySelectorAll("a")).filter(
      (a) => a.textContent === "重新打包這個版本",
    );
    expect(again.map((a) => a.getAttribute("href"))).toEqual(
      offered ? [`/skills/${SKILL}/package?version=${VERSION}`] : [],
    );
  });
}

test("an available package offers its bytes, not packaging it again", async () => {
  vi.stubGlobal("fetch", () => json({ downloads: [artifact] }));
  await render(<Downloads />, () => text().includes("csv-cleanup-v2.zip"));

  expect(text()).not.toContain("重新打包這個版本");
});

test("04 丙-91 a lost row shows its own note and none of the expired-row facts", async () => {
  vi.stubGlobal("fetch", () =>
    json({
      downloads: [
        {
          ...artifact,
          artifact_id: ARTIFACT,
          servable: false,
          serve_state: {
            value: "lost",
            label: "檔案遺失,不再提供下載",
            note: "這不是保存期到期——檔案在保存期內就不見了,是平台這一側的問題。同一版本重新打包一次可以拿回同樣的內容;如果再次發生,請回報。",
          },
          expires_at: "2099-01-01T00:00:00Z",
        },
      ],
    }),
  );
  await render(<Downloads />, () => text().includes("csv-cleanup-v2.zip"));

  expect(text()).toContain("是平台這一側的問題");
  expect(text()).toContain("請回報");
  const row = container.querySelector(".download-item")!;
  expect(row.textContent).toContain("檔案遺失");
  expect(row.textContent).not.toContain("已過期");
  expect(row.textContent).not.toContain("檔案已刪除");
  expect(row.textContent).not.toContain("這筆紀錄保留");
  expect(row.textContent).not.toContain("到期時間");
  expect(
    Array.from(container.querySelectorAll("a")).filter((a) =>
      (a.getAttribute("href") ?? "").includes("/content"),
    ),
  ).toHaveLength(0);
});

test("丙-142 逐列複述提到清單層級：兩列，但那四句話各只印一次", async () => {
  vi.stubGlobal("fetch", () =>
    json({
      downloads: [
        artifact,
        {
          ...artifact,
          artifact_id: "77777777-7777-4777-8777-777777777777",
          file_name: "csv-v1.zip",
        },
      ],
    }),
  );
  await render(<Downloads />, () => text().includes("csv-v1.zip"));

  expect(container.querySelectorAll(".download-item")).toHaveLength(2);
  expect(occurrences("單一小工具：依套件內的 INSTALL.md 安裝")).toBe(1);
  expect(occurrences("到期後不再提供下載")).toBe(1);
  expect(occurrences("不是簽章")).toBe(1);
  expect(occurrences("與平台稽核事件的保存期限、可見範圍不同")).toBe(1);

  expect(occurrences("到期時間")).toBe(2);
  expect(occurrences("狀態：可下載")).toBe(2);
  expect(occurrences("sha256:bbbb")).toBe(2);
  expect(container.querySelector('[title*="INSTALL.md"]')).toBeNull();
});

test("§2.4 不能下載的那一列，在連結原本的位置說出是哪一種不能", async () => {
  vi.stubGlobal("fetch", () =>
    json({
      downloads: [
        {
          ...artifact,
          servable: false,
          serve_state: {
            value: "quarantined",
            label: "檢查中(尚未可下載)",
            note: "打包完成,驗證還沒結束。這是暫時狀態。",
          },
        },
      ],
    }),
  );
  await render(<Downloads />, () => text().includes("csv-cleanup-v2.zip"));

  expect(text()).not.toContain("目前不提供下載");
  const row = container.querySelector(".download-item")!;
  const paragraphs = Array.from(row.children).filter((el) => el.tagName === "P");
  const actions = paragraphs[paragraphs.length - 1];
  expect(actions.textContent).toContain("檢查中(尚未可下載)");
  expect(
    Array.from(container.querySelectorAll("a")).filter((a) =>
      (a.getAttribute("href") ?? "").includes("/content"),
    ),
  ).toHaveLength(0);
});

test("WS-002 an empty package list describes current availability and offers a next step", async () => {
  vi.stubGlobal("fetch", () => json({ downloads: [] }));
  await render(<Downloads />, () => text().includes("目前沒有可顯示的套件"));

  expect(text()).toContain("要打包，先從 資產庫 選擇版本。");
  expect(text()).not.toContain("還沒有打包過");
  expect(container.querySelector(".badge-expired")).toBeNull();
});

test("an unreadable download list offers retry without claiming the workspace is empty", async () => {
  let reads = 0;
  vi.stubGlobal("fetch", () => {
    reads++;
    return json({
      downloads: reads === 1 ? [artifact, { ...artifact, serve_state: null }] : [artifact],
    });
  });
  await render(<Downloads />, () => text().includes("暫時無法讀取下載紀錄"));
  expect(reads).toBe(1);
  expect(container.querySelectorAll(".download-item")).toHaveLength(0);
  expect(text()).not.toContain("目前沒有可顯示的套件");
  await act(async () => button("再試一次")!.click());
  await waitFor(() => container.querySelectorAll(".download-item").length === 1);
  expect(reads).toBe(2);
  expect(text()).toContain("csv-cleanup-v2.zip");
  expect(container.querySelector(`a[href="/downloads/${ARTIFACT}/content"]`)).not.toBeNull();
  expect(text()).not.toContain("暫時無法讀取下載紀錄");
});

test("an artifact without source version metadata names the missing information", async () => {
  vi.stubGlobal("fetch", () =>
    json({ downloads: [{ ...artifact, skill_version_id: undefined, version_number: undefined }] }),
  );
  await render(<Downloads />, () => text().includes("csv-cleanup-v2.zip"));
  expect(text()).toContain("小工具 Version ID：未提供");
  expect(text()).not.toContain("（v）");
});

const pluginArtifact: DownloadArtifact = {
  artifact_id: "55555555-5555-4555-8555-555555555555",
  plugin: {
    name: "pdf-toolkit",
    version: "1.1.0",
    members: [
      { skill_id: SKILL, skill_version_id: VERSION, name: "summariser", version_number: 3 },
      {
        skill_id: SKILL_B,
        skill_version_id: "22222222-2222-2222-2222-333333333333",
        name: "splitter",
        version_number: 1,
      },
    ],
  },
  target: "standard",
  file_name: "pdf-toolkit-1.1.0-plugin.zip",
  size_bytes: 8192,
  content_hash: "sha256:plugin-aa",
  manifest_hash: "sha256:plugin-bb",
  status: "available",
  servable: true,
  serve_state: { value: "available", label: "可下載", note: "" },
  version_state: {
    value: "plugin",
    label: "Plugin pdf-toolkit 1.1.0",
    note: "這一份是一組小工具打成的 Agent Plugin，成員各自釘住一個版本，內容不會改變；只含 Agent 小工具，不含 MCP 設定或宿主專屬元件。",
  },
  expires_at: "2099-01-01T00:00:00Z",
  created_at: "2026-09-10T00:00:00Z",
  download_count: 0,
  includes_test_cases: false,
};

test("PACK-018 a Plugin download row shows the plugin's name, version and members instead of a skill version number", async () => {
  vi.stubGlobal("fetch", () => json({ downloads: [pluginArtifact] }));
  await render(<Downloads />, () => text().includes("pdf-toolkit-1.1.0-plugin.zip"));

  expect(text()).toContain("Plugin pdf-toolkit 1.1.0");
  expect(text()).toContain("summariser");
  expect(text()).toContain("splitter");
  expect(text()).not.toContain("小工具 Version ID");
  expect(text()).not.toContain("來源小工具");

  const hrefs = Array.from(container.querySelectorAll("a")).map((a) => a.getAttribute("href"));
  expect(hrefs).toContain(`/skills/${SKILL}/versions/${VERSION}`);
  expect(hrefs).toContain(`/skills/${SKILL_B}/versions/22222222-2222-2222-2222-333333333333`);
});

test.each([
  [artifact, `/skills/${SKILL}/versions/${VERSION}`, "來源版本"],
  [{ ...artifact, skill_version_id: undefined }, `/skills/${SKILL}`, "來源小工具"],
])("a saved artifact links to its most precise available source", async (saved, href, label) => {
  vi.stubGlobal("fetch", () => json({ downloads: [saved] }));
  await render(<Downloads />, () => text().includes("csv-cleanup-v2.zip"));

  const source = Array.from(container.querySelectorAll("a")).find((link) =>
    link.textContent?.includes(label),
  );
  expect(source?.getAttribute("href")).toBe(href);
});

test("deleting a download names its scope and reveals the acknowledged result", async () => {
  const calls: Array<{ url: string; method?: string }> = [];
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    calls.push({ url: String(input), method: init?.method });
    if (init?.method === "DELETE") return Promise.resolve(new Response(null, { status: 204 }));
    return json({ downloads: calls.some((c) => c.method === "DELETE") ? [] : [artifact] });
  });
  await render(<Downloads selectedArtifact={ARTIFACT} />, () =>
    text().includes("csv-cleanup-v2.zip"),
  );

  await act(async () => button("刪除")?.click());
  expect(container.querySelector(".confirm-scope")?.textContent).toContain("csv-cleanup-v2.zip");
  expect(text()).toContain("已記錄的下載紀錄保留");
  expect(calls.some((c) => c.method === "DELETE")).toBe(false);

  await act(async () => button("確認刪除")?.click());
  await waitFor(() => calls.some((c) => c.method === "DELETE"));
  expect(calls.find((c) => c.method === "DELETE")?.url).toContain(`/downloads/${ARTIFACT}`);
  await waitFor(() => container.querySelector(".download-item") === null);
  const result = container.querySelector("#download-history-heading-delete-result")!;
  expect(result.textContent).toContain("已刪除「csv-cleanup-v2.zip」的下載檔案");
  expect(document.activeElement).toBe(result);
  expect(text()).not.toContain("這個工作區目前找不到這筆交付紀錄");
});

function downloadDeletionFixture() {
  let deleted = false;
  let failingRead = false;
  let finish!: (status: number | "network", committed: boolean) => void;
  const writes: string[] = [];
  let reads = 0;
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const path = new URL(String(input), "http://localhost").pathname;
    if (init?.method === "DELETE") {
      writes.push(path);
      return new Promise<Response>((resolve, reject) => {
        finish = (status, committed) => {
          deleted = committed;
          if (status === "network") reject(new TypeError("connection lost"));
          else
            resolve(
              status === 204 ? new Response(null, { status }) : new Response("{}", { status }),
            );
        };
      });
    }
    if (path === "/downloads") {
      reads += 1;
      return failingRead
        ? json({ error: "unavailable" }, 503)
        : json({ downloads: deleted ? [] : [artifact] });
    }
    return json({ error: "not found" }, 404);
  });
  return {
    writes,
    reads: () => reads,
    finish: (status: number | "network", committed: boolean) => finish(status, committed),
    failRead: () => {
      failingRead = true;
    },
    recoverRead: () => {
      failingRead = false;
    },
  };
}

async function startDownloadDeletion() {
  await render(
    <>
      <Downloads />
      <button id="other-download-work">其他工作</button>
    </>,
    () => text().includes("csv-cleanup-v2.zip"),
  );
  await act(async () => button("刪除")!.click());
  await act(async () => button("確認刪除")!.click());
  await waitFor(() => button("送出中…")?.disabled === true);
}

test.each([
  { name: "server reply before commit", status: 503, committed: false, readFails: false },
  { name: "network loss after commit", status: "network", committed: true, readFails: false },
  {
    name: "server reply after commit and failed reread",
    status: 503,
    committed: true,
    readFails: true,
  },
  {
    name: "network loss before commit and failed reread",
    status: "network",
    committed: false,
    readFails: true,
  },
] as const)(
  "download deletion handles $name without inventing an outcome or resending",
  async (scenario) => {
    const fixture = downloadDeletionFixture();
    await startDownloadDeletion();
    if (scenario.readFails) fixture.failRead();
    await act(async () => fixture.finish(scenario.status, scenario.committed));
    await waitFor(
      () =>
        container.querySelector('#download-history-heading-delete-result [role="alert"]') !== null,
    );
    const result = container.querySelector("#download-history-heading-delete-result")!;
    expect(result.textContent).toContain("沒有收到可確認的刪除回應");
    expect(result.textContent).not.toContain("沒有刪成");
    expect(result.textContent).not.toContain("已刪除");
    expect(document.activeElement).toBe(result);
    expect(fixture.reads()).toBe(2);
    expect(fixture.writes).toEqual([`/downloads/${ARTIFACT}`]);
    if (scenario.readFails) {
      expect(text()).toContain("暫時無法讀取下載紀錄");
      expect(text()).not.toContain("目前沒有可顯示的套件");
      expect(container.querySelector(".download-item")).toBeNull();
      fixture.recoverRead();
      await act(async () => button("再試一次")!.click());
      await waitFor(() => !text().includes("暫時無法讀取下載紀錄"));
      expect(fixture.reads()).toBe(3);
    }
    expect(container.querySelectorAll(".download-item")).toHaveLength(scenario.committed ? 0 : 1);
    expect(fixture.writes).toHaveLength(1);
    if (!scenario.committed) {
      if (scenario.readFails) {
        expect(button("確認刪除")).toBeUndefined();
        await act(async () => button("刪除")!.click());
      }
      await act(async () => button("確認刪除")!.click());
      await waitFor(() => fixture.writes.length === 2);
      await act(async () => fixture.finish(204, true));
      await waitFor(() => result.textContent?.includes("已刪除「csv-cleanup-v2.zip」") ?? false);
      expect(container.querySelectorAll(".download-item")).toHaveLength(0);
      expect(fixture.writes).toEqual([`/downloads/${ARTIFACT}`, `/downloads/${ARTIFACT}`]);
    }
  },
);

test("download deletion preserves a user's later focus", async () => {
  const fixture = downloadDeletionFixture();
  await startDownloadDeletion();
  const other = container.querySelector<HTMLButtonElement>("#other-download-work")!;
  await act(async () => other.focus());
  await act(async () => fixture.finish(204, true));
  await waitFor(() => text().includes("已刪除「csv-cleanup-v2.zip」"));
  expect(document.activeElement).toBe(other);
  expect(fixture.writes).toHaveLength(1);
});

test("download deletion keeps its receipt when the subsequent list read fails", async () => {
  const fixture = downloadDeletionFixture();
  await startDownloadDeletion();
  fixture.failRead();
  await act(async () => fixture.finish(204, true));
  await waitFor(() => text().includes("已刪除「csv-cleanup-v2.zip」"));
  expect(text()).toContain("暫時無法讀取下載紀錄");
  expect(text()).not.toContain("目前沒有可顯示的套件");
  expect(fixture.writes).toHaveLength(1);
  fixture.recoverRead();
  await act(async () => button("再試一次")!.click());
  await waitFor(() => text().includes("目前沒有可顯示的套件"));
  expect(text()).toContain("已刪除「csv-cleanup-v2.zip」");
  expect(fixture.reads()).toBe(3);
  expect(fixture.writes).toHaveLength(1);
});

test("download deletion refuses a forbidden request and clears old feedback when asked again", async () => {
  const fixture = downloadDeletionFixture();
  await startDownloadDeletion();
  await act(async () => fixture.finish(403, false));
  await waitFor(() => text().includes("沒有刪成"));
  expect(text()).not.toContain("沒有收到可確認的刪除回應");
  expect(fixture.reads()).toBe(1);
  expect(container.querySelectorAll(".download-item")).toHaveLength(1);
  await act(async () => button("取消")!.click());
  await act(async () => button("刪除")!.click());
  await waitFor(() => !text().includes("沒有刪成"));
  expect(button("確認刪除")).toBe(document.activeElement);
  expect(fixture.writes).toHaveLength(1);
});

test("04 丙-14 the packaging page picks the version from a list, and ?version= is the default", async () => {
  const calls = stubPlatform();
  await render(<Packaging />, () => text().includes("這些設定可以打包"));

  const select = container.querySelector<HTMLSelectElement>("select")!;
  expect(select.value).toBe(VERSION);
  expect(text()).toContain("正在打包 v2（最新版本）");
  expect(text()).toContain("v2（最新）");
  expect(text()).toContain("v1");

  const setValue = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!;
  await act(async () => {
    setValue.call(select, OLDER_VERSION);
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await waitFor(() =>
    calls.some((u) => u.includes(`/versions/${OLDER_VERSION}/packaging/preview`)),
  );
  expect(text()).toContain(OLDER_VERSION);
  expect(text()).toContain("正在打包 v1");
  expect(text()).not.toContain("最新版本）");
});

test.each([
  ["versions", queryKeys.skills.versions(SKILL)],
  ["skill", queryKeys.skills.embedded(SKILL)],
] as const)("the package label does not claim latest while %s is paused", async (_name, key) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const requests = trackPlatformRequests();
  cachePackagingContext();
  await render(<Packaging />, () => text().includes("正在打包 v2（最新版本）"));

  await act(async () => onlineManager.setOnline(false));
  await act(async () => {
    await queryClient.refetchQueries({ queryKey: key, type: "active" });
  });
  await waitFor(
    () =>
      queryClient.getQueryState(key)?.fetchStatus === "paused" &&
      !text().includes("正在打包 v2（最新版本）") &&
      (key !== queryKeys.skills.versions(SKILL) ||
        text().includes("等待連線以確認版本清單；目前無法確認最新版本。")),
  );
  expect(text()).toContain("正在打包 v2");
  expect(text()).not.toContain("正在打包 v2（最新版本）");
  if (_name === "versions") {
    expect(text()).toContain("等待連線以確認版本清單；目前無法確認最新版本。");
    const select = container.querySelector<HTMLSelectElement>("select");
    expect(select?.disabled).toBe(false);
    expect(select?.value).toBe(VERSION);
    expect(
      Array.from(select?.options ?? []).find((option) => option.value === VERSION)?.textContent,
    ).toContain("上次讀取時最新");
  }

  await act(async () => onlineManager.setOnline(true));
  await waitFor(
    () =>
      queryClient.getQueryState(key)?.fetchStatus === "idle" &&
      text().includes("正在打包 v2（最新版本）"),
  );
  const targetPath = _name === "versions" ? "/versions" : "?view=embedded";
  expect(requests.filter((request) => request.url.includes(targetPath)).length).toBeGreaterThan(0);
});

test("an errored version read does not confirm the package label as latest", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const requests = trackPlatformRequests();
  cachePackagingContext();
  await render(<Packaging />, () => text().includes("正在打包 v2（最新版本）"));
  let failNext = true;
  const previousFetch = globalThis.fetch;
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes(`/skills/${SKILL}/versions`) && failNext) {
      failNext = false;
      return json({ error: "temporary" }, 503);
    }
    return previousFetch(input, init);
  });

  await act(async () => {
    await queryClient.refetchQueries({
      queryKey: queryKeys.skills.versions(SKILL),
      type: "active",
    });
  });
  await waitFor(
    () =>
      queryClient.getQueryState(queryKeys.skills.versions(SKILL))?.status === "error" &&
      container.querySelector('[role="alert"]') !== null,
  );

  expect(text()).toContain("正在打包 v2");
  expect(text()).not.toContain("正在打包 v2（最新版本）");
  expect(requests.some((request) => request.url.includes("/versions"))).toBe(true);
});

test("a background version read removes the latest claim until it settles", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  trackPlatformRequests();
  cachePackagingContext();
  await render(<Packaging />, () => text().includes("正在打包 v2（最新版本）"));
  const previousFetch = globalThis.fetch;
  let resolveVersions!: (response: Response) => void;
  let holdVersions = true;
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes(`/skills/${SKILL}/versions`) && holdVersions)
      return new Promise<Response>((resolve) => {
        resolveVersions = resolve;
      });
    return previousFetch(input, init);
  });

  await act(async () => {
    void queryClient.refetchQueries({ queryKey: queryKeys.skills.versions(SKILL), type: "active" });
  });
  await waitFor(
    () =>
      queryClient.getQueryState(queryKeys.skills.versions(SKILL))?.fetchStatus === "fetching" &&
      !text().includes("正在打包 v2（最新版本）"),
  );
  expect(text()).toContain("正在打包 v2");
  expect(text()).not.toContain("正在打包 v2（最新版本）");

  holdVersions = false;
  await act(async () => resolveVersions(new Response(JSON.stringify(VERSIONS), { status: 200 })));
  await waitFor(() => text().includes("正在打包 v2（最新版本）"));
});

const IDENTITY_VERSION = "cd12ab34-ef56-4789-8abc-000000000002";

test.each([false, true])(
  "version UUID picker value upper=%s uses the exact returned option without an automatic pick",
  async (upper) => {
    const returned = upper ? IDENTITY_VERSION : IDENTITY_VERSION.toUpperCase();
    const selected = upper ? IDENTITY_VERSION.toUpperCase() : IDENTITY_VERSION;
    stubPlatform({
      versions: {
        versions: [VERSIONS.versions[0], { ...VERSIONS.versions[1], version_id: returned }],
      },
    });
    const pick = vi.fn();
    await render(
      <SkillVersionPicker skillId={SKILL} value={selected} onPick={pick} />,
      () => queryClient.isFetching() === 0,
    );
    const select = container.querySelector("select")!;
    expect(select.value).toBe(returned);
    expect(select.options).toHaveLength(2);
    expect(select.selectedOptions[0].textContent).toContain("v1・");
    expect(text()).not.toContain("不在下面的清單裡");
    expect(pick).not.toHaveBeenCalled();
  },
);

test("version UUID picker preserves a genuinely different selection as unknown", async () => {
  stubPlatform();
  const pick = vi.fn();
  await render(
    <SkillVersionPicker skillId={SKILL} value={IDENTITY_VERSION} onPick={pick} />,
    () => queryClient.isFetching() === 0,
  );
  expect(container.querySelector("select")?.value).toBe(IDENTITY_VERSION);
  expect(text()).toContain("不在下面的清單裡");
  expect(pick).not.toHaveBeenCalled();
});

test.each([false, true])(
  "version UUID packaging label upper=%s identifies latest without changing the request",
  async (upper) => {
    const returned = upper ? IDENTITY_VERSION : IDENTITY_VERSION.toUpperCase();
    const selected = upper ? IDENTITY_VERSION.toUpperCase() : IDENTITY_VERSION;
    setSearch({ version: selected });
    const calls = stubPlatform({
      skill: { ...skill, version: { ...skill.version, version_id: returned } },
      versions: { versions: [{ ...VERSIONS.versions[0], version_id: returned }] },
    });
    await render(<Packaging />, () => text().includes("v2（最新）"));
    expect(text()).toContain("正在打包 v2（最新版本）");
    expect(container.querySelector<HTMLSelectElement>(`#skill-version-${SKILL}`)?.value).toBe(
      returned,
    );
    expect(calls.some((call) => call.includes(`/versions/${selected}/packaging/preview?`))).toBe(
      true,
    );
  },
);

test.each([false, true])(
  "version UUID historical packaging upper=%s keeps its number without a latest claim",
  async (upper) => {
    const returned = upper ? IDENTITY_VERSION : IDENTITY_VERSION.toUpperCase();
    const selected = upper ? IDENTITY_VERSION.toUpperCase() : IDENTITY_VERSION;
    setSearch({ version: selected });
    stubPlatform({
      versions: {
        versions: [VERSIONS.versions[0], { ...VERSIONS.versions[1], version_id: returned }],
      },
    });
    await render(<Packaging />, () => text().includes("v1・"));
    expect(text()).toContain("正在打包 v1");
    expect(text()).not.toContain("正在打包 v1（最新版本）");
    expect(container.querySelector<HTMLSelectElement>(`#skill-version-${SKILL}`)?.value).toBe(
      returned,
    );
  },
);

test("an empty cached version list is unknown while paused and returns after reconnecting", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  trackPlatformRequests();
  queryClient.setQueryData(queryKeys.skills.versions(SKILL), { versions: [] });
  const previousFetch = globalThis.fetch;
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
    String(input).includes(`/skills/${SKILL}/versions`)
      ? json({ versions: [] })
      : previousFetch(input, init),
  );
  await render(<SkillVersionPicker skillId={SKILL} value="" onPick={() => undefined} />, () =>
    text().includes("這個工作區沒有這個小工具的任何版本可選"),
  );
  await act(async () => onlineManager.setOnline(false));
  await act(async () => {
    await queryClient.refetchQueries({
      queryKey: queryKeys.skills.versions(SKILL),
      type: "active",
    });
  });
  await waitFor(
    () =>
      queryClient.getQueryState(queryKeys.skills.versions(SKILL))?.fetchStatus === "paused" &&
      text().includes("等待連線以確認版本清單；目前無法確認最新版本。"),
  );
  await act(async () => Promise.resolve());
  expect(queryClient.getQueryState(queryKeys.skills.versions(SKILL))?.status).toBe("success");
  expect(queryClient.getQueryState(queryKeys.skills.versions(SKILL))?.fetchStatus).toBe("paused");
  expect(queryClient.getQueryState(queryKeys.skills.versions(SKILL))?.data).toEqual({
    versions: [],
  });
  expect(text()).not.toContain("這個工作區沒有這個小工具的任何版本可選");

  await act(async () => onlineManager.setOnline(true));
  await waitFor(
    () =>
      queryClient.getQueryState(queryKeys.skills.versions(SKILL))?.fetchStatus === "idle" &&
      text().includes("這個工作區沒有這個小工具的任何版本可選"),
  );
});

test("WS-004 taking the file preserves its dated record until an explicit refresh confirms the download", async () => {
  let served = false;
  const reads: string[] = [];
  vi.stubGlobal("fetch", (input: string) => {
    reads.push(String(input));
    return json({ downloads: [{ ...artifact, download_count: served ? 1 : 0 }] });
  });
  const stopNav = (e: Event) => e.preventDefault();
  document.addEventListener("click", stopNav, true);

  await render(<Downloads />, () => text().includes("csv-cleanup-v2.zip"));
  expect(text()).toContain("這份清單取得時還沒有下載紀錄");
  expect(text()).toContain("這份交付清單上次取得於");
  const readsBefore = reads.length;

  served = true;
  const link = Array.from(container.querySelectorAll("a")).find((a) =>
    (a.getAttribute("href") ?? "").includes("/content"),
  )!;
  await act(async () =>
    link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })),
  );
  document.removeEventListener("click", stopNav, true);
  expect(reads).toHaveLength(readsBefore);
  expect(queryClient.getQueryState(queryKeys.packaging.downloads)?.isInvalidated).toBe(true);
  expect(text()).toContain("誰下載過、什麼時候（0）");
  await act(async () => button("重新整理")!.click());
  await waitFor(() => text().includes("誰下載過、什麼時候（1）"));

  expect(reads).toHaveLength(readsBefore + 1);
  expect(text()).not.toContain("這份清單取得時還沒有下載紀錄");
});

test("WS-004 the same link on the packaging page marks the download list stale too", async () => {
  stubPlatform();
  const stopNav = (e: Event) => e.preventDefault();
  document.addEventListener("click", stopNav, true);

  await render(<Packaging />, () => text().includes("這些設定可以打包"));
  await act(async () => button("建立下載套件")?.click());
  await waitFor(() => text().includes("套件已建立"));

  queryClient.setQueryData(["downloads"], { downloads: [] });
  expect(queryClient.getQueryState(["downloads"])?.isInvalidated).toBe(false);

  const link = Array.from(container.querySelectorAll("a")).find((a) =>
    (a.getAttribute("href") ?? "").includes("/content"),
  )!;
  await act(async () =>
    link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })),
  );
  document.removeEventListener("click", stopNav, true);

  expect(queryClient.getQueryState(["downloads"])?.isInvalidated).toBe(true);
});

test("R4: picking a version changes the address, so the packaging preview can be linked", async () => {
  const calls = stubPlatform();
  await render(<Packaging />, () => text().includes("這些設定可以打包"));

  const select = container.querySelector<HTMLSelectElement>("select")!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!;
  await act(async () => {
    setValue.call(select, OLDER_VERSION);
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });

  expect(search.version).toBe(OLDER_VERSION);

  await waitFor(() =>
    calls.some((u) => u.includes(`/versions/${OLDER_VERSION}/packaging/preview`)),
  );
  expect(select.value).toBe(OLDER_VERSION);
});

function stubBuild(me: typeof ME, post: () => Promise<Response>) {
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/me")) return json(me);
    if (url.endsWith("/versions")) return json(VERSIONS);
    if (url.includes("/packaging/targets")) return json(targets);
    if (url.includes("/packaging/preview")) {
      return json({
        target: "standard",
        allowed: true,
        validation: emptyValidation,
        dependencies: [],
        included_test_cases: [],
        excluded_test_cases: [],
        excluded_files: [],
        retention_days: 23,
      });
    }
    if (url.includes("/packaging") && init?.method === "POST") return post();
    if (url.includes(`/api/skills/${SKILL}`)) return json(skill);
    return json({ error: "not found" }, 404);
  });
}

const BUILD_UNINVITED_REASON = "平台目前只讓有封測邀請的帳號建立下載套件。";

test("an uninvited account finds the build button disabled with the invite rule as its stated reason", async () => {
  let posted = false;
  stubBuild({ ...ME, invited: false }, () => {
    posted = true;
    return json({ error: "closed beta" }, 403);
  });
  await render(<Packaging />, () => text().includes("這些設定可以打包"));
  await waitFor(() => button("建立下載套件")?.disabled === true);

  const build = button("建立下載套件")!;
  const reason = container.querySelector(`#${build.getAttribute("aria-describedby")}`);
  expect(reason?.textContent).toBe(BUILD_UNINVITED_REASON);
  await act(async () => build.click());
  expect(posted).toBe(false);
});

test("丙-153 an invited account sees no invite rule, and a 403 that still arrives is told in Chinese with the footer route", async () => {
  stubBuild(ME, () => json({ error: "closed beta" }, 403));
  await render(<Packaging />, () => text().includes("這些設定可以打包"));

  expect(text()).not.toContain(BUILD_UNINVITED_REASON);
  expect(button("建立下載套件")?.disabled).toBe(false);

  await act(async () => button("建立下載套件")?.click());
  await waitFor(() => text().includes("這個帳號還沒有封測邀請"));

  expect(text()).toContain("用頁尾的「回報問題」選「我想要的東西，這裡沒有」");
  expect(text()).not.toContain("closed beta");
});

test("an unconfirmed package build offers verification before a deliberate resend without raw server text", async () => {
  stubBuild(ME, () => json({ error: "internal error" }, 500));
  queryClient.setQueryData(queryKeys.packaging.downloads, { downloads: [] });
  expect(queryClient.getQueryState(queryKeys.packaging.downloads)?.isInvalidated).toBe(false);
  await render(<Packaging />, () => text().includes("這些設定可以打包"));

  await act(async () => button("建立下載套件")?.click());
  await waitFor(
    () => container.querySelector('[aria-label="套件建立結果"] [role="alert"]') !== null,
  );
  expect(text()).toContain("無法確認套件是否已建立");

  expect(text()).not.toContain("internal error");
  expect(button("核對後用目前設定重新建立")).toBeDefined();
  expect(
    container.querySelector('a[href="/workspace/downloads#delivery-history-heading"]')?.textContent,
  ).toBe("另開交付紀錄核對結果");
  expect(text()).not.toContain("套件沒有建立成功");
  expect(queryClient.getQueryState(queryKeys.packaging.downloads)?.isInvalidated).toBe(true);
});

test("a not-sent operation requests identity confirmation without claiming a submitted package", async () => {
  stubBuild(ME, () => Promise.reject(new SessionNotReadyError()));
  await render(<Packaging />, () => text().includes("這些設定可以打包"));
  await act(async () => button("建立下載套件")?.click());
  await waitFor(() => text().includes("這次操作尚未送出"));
  expect(container.querySelector('a[href$="#version-deliverables-title"]')).toBeNull();
  expect(text()).not.toContain("這次提交：");
  expect(text()).not.toContain("無法確認套件是否已建立");
});

test("a build the server blocks says the server's reason instead of inviting another press", async () => {
  stubBuild(ME, () =>
    json(
      {
        error: "這個 Skill 已被平台下架，所以無法再產出或下載套件",
        blocked_reason: "taken_down",
      },
      422,
    ),
  );
  await render(<Packaging />, () => text().includes("這些設定可以打包"));

  await act(async () => button("建立下載套件")?.click());
  await waitFor(() =>
    text().includes("套件沒有建立：這個 Skill 已被平台下架，所以無法再產出或下載套件。"),
  );

  expect(text()).not.toContain("可以再按一次");
});

test("丙-150 打包預覽讀不到這個版本時，說回上一步重新挑一次版本", async () => {
  vi.stubGlobal("fetch", (input: string) => {
    const url = String(input);
    if (url.endsWith("/versions")) return json(VERSIONS);
    if (url.includes("/packaging/targets")) return json(targets);
    if (url.includes("/packaging/preview")) return json({ error: "skill version not found" }, 404);
    if (url.includes(`/api/skills/${SKILL}`)) return json(skill);
    return json({ error: "not found" }, 404);
  });
  await render(<Packaging />, () => text().includes("標準 Agent 小工具套件"));
  await waitFor(() => text().includes("這個版本讀不到"));

  expect(text()).toContain("回上一步重新挑一次版本");
  expect(text()).not.toContain("skill version not found");
  expect(button("再試一次")).toBeUndefined();
});

test("a preview the deployment cannot serve says the server's own Chinese reason", async () => {
  vi.stubGlobal("fetch", (input: string) => {
    const url = String(input);
    if (url.endsWith("/versions")) return json(VERSIONS);
    if (url.includes("/packaging/targets")) return json(targets);
    if (url.includes("/packaging/preview"))
      return json({ error: "這個部署沒有設定這個打包目標，請聯絡管理者" }, 503);
    if (url.includes(`/api/skills/${SKILL}`)) return json(skill);
    return json({ error: "not found" }, 404);
  });
  await render(<Packaging />, () => text().includes("標準 Agent 小工具套件"));

  await waitFor(() =>
    text().includes("無法確認預覽：這個部署沒有設定這個打包目標，請聯絡管理者。"),
  );
});

test.each([
  { status: 404, reason: "找不到這個 Skill 版本", prefix: "套件沒有建立：" },
  {
    status: 503,
    reason: "這個部署沒有接上套件儲存，暫時拿不到套件內容，請聯絡管理者",
    prefix: "平台回覆：",
  },
])(
  "a build refused with $status says the server's reason, not another press",
  async ({ status, reason, prefix }) => {
    stubBuild(ME, () => json({ error: reason }, status));
    await render(<Packaging />, () => text().includes("這些設定可以打包"));

    await act(async () => button("建立下載套件")?.click());
    await waitFor(() => text().includes(`${prefix}${reason}。`));

    expect(text()).not.toContain("可以再按一次");
  },
);

test("丙-150 部署沒有設定打包目標時，503 說沒有預覽而不是英文句子", async () => {
  vi.stubGlobal("fetch", (input: string) => {
    const url = String(input);
    if (url.endsWith("/versions")) return json(VERSIONS);
    if (url.includes("/packaging/targets")) return json(targets);
    if (url.includes("/packaging/preview")) {
      return json({ error: "no packaging targets are configured on this deployment" }, 503);
    }
    if (url.includes(`/api/skills/${SKILL}`)) return json(skill);
    return json({ error: "not found" }, 404);
  });
  await render(<Packaging />, () => text().includes("標準 Agent 小工具套件"));
  await waitFor(() => text().includes("打包服務目前不可用，無法確認預覽。請再試一次。"));

  expect(text()).not.toContain("no packaging targets are configured");
});

test("打包預覽發生未分類讀取錯誤時，不顯示伺服器原始訊息", async () => {
  vi.stubGlobal("fetch", (input: string) => {
    const url = String(input);
    if (url.endsWith("/versions")) return json(VERSIONS);
    if (url.includes("/packaging/targets")) return json(targets);
    if (url.includes("/packaging/preview")) {
      return json({ error: "database connection details" }, 500);
    }
    if (url.includes(`/api/skills/${SKILL}`)) return json(skill);
    return json({ error: "not found" }, 404);
  });
  await render(<Packaging />, () => text().includes("標準 Agent 小工具套件"));
  await waitFor(() => text().includes("暫時無法讀取打包預覽"));

  expect(text()).toContain("請重新整理，或稍後再試");
  expect(text()).not.toContain("database connection details");
});

test("丙-155⑦ purged 的列印 serve_state.note，不印到期時間或已過期的事實", async () => {
  vi.stubGlobal("fetch", () =>
    json({
      downloads: [
        {
          ...artifact,
          artifact_id: ARTIFACT,
          servable: false,
          serve_state: {
            value: "purged",
            label: "檔案已不存在,紀錄保留",
            note: "儲存的位元組已經不在了,而這一列還在。同一版本可以再打包一次。",
          },
          expires_at: "2099-01-01T00:00:00Z",
        },
      ],
    }),
  );
  await render(<Downloads />, () => text().includes("csv-cleanup-v2.zip"));

  expect(text()).toContain("儲存的位元組已經不在了");
  const row = container.querySelector(".download-item")!;
  expect(row.textContent).toContain("檔案不存在");
  expect(row.textContent).not.toContain("已過期");
  expect(row.textContent).not.toContain("檔案已刪除");
  expect(row.textContent).not.toContain("到期時間");
});

test.each([
  ["withheld", "不再提供下載", "這個 Skill 已被平台下架，所以無法再產出或下載套件"],
  [
    "rejected",
    "已拒絕(打包後未通過驗證)",
    "這一份不會被提供。要再拿到同樣的內容,回到該版本重新打包一次。",
  ],
  ["quarantined", "檢查中(尚未可下載)", "打包完成,驗證還沒結束。這是暫時狀態。"],
])(
  "a %s download prints the server's reason instead of an expiry time",
  async (value, label, note) => {
    vi.stubGlobal("fetch", () =>
      json({
        downloads: [
          {
            ...artifact,
            artifact_id: ARTIFACT,
            servable: false,
            serve_state: { value, label, note },
            expires_at: "2099-01-01T00:00:00Z",
          },
        ],
      }),
    );
    await render(<Downloads />, () => text().includes("csv-cleanup-v2.zip"));

    const row = container.querySelector(".download-item")!;
    expect(row.textContent).toContain(note);
    expect(row.textContent).not.toContain("到期時間");
  },
);

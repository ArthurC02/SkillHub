import { StrictMode, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { onlineManager } from "@tanstack/react-query";
import App from "../../app/App";
import { queryClient } from "../../core/api/queryClient";
import { queryKeys } from "../../core/api/queryKeys";
import { router } from "../../app/router";
import type { PreflightResponse } from "./lab.service";
import { DEFAULT_WAIT_MS, pollUntil } from "../../testing/poll";
import { preloadEveryPage } from "../../testing/pages";
import { RUN, platformResponse } from "../../testing/fixtures/platform";

beforeAll(preloadEveryPage);

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  queryClient.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const SKILL = "11111111-1111-1111-1111-111111111111";
const VERSION = "22222222-2222-2222-2222-222222222222";
const OLDER_VERSION = "44444444-4444-4444-4444-444444444444";
const UNKNOWN_VERSION = "66666666-6666-6666-6666-666666666666";
const TEST_CASE = "33333333-3333-3333-3333-333333333333";
const OTHER_SKILL = "55555555-5555-5555-5555-555555555555";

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

function summary(hash: string, files: string[]): PreflightResponse {
  return {
    summary_hash: hash,
    estimated_cost: {
      low_credits: 13,
      typical_credits: 78,
      high_credits: 390,
      basis: "估計值,非報價。來源:M2 基準試跑 45 個小工具的閘道實付分布。",
    },
    notes: ["以上任何一項變更都會產生新的摘要,必須重新確認。"],
    summary: {
      skill_version_id: VERSION,
      skill_content_hash: "sha256:abc",
      test_case_id: TEST_CASE,
      datasets: files.map((name, i) => ({
        dataset_id: `d${i}`,
        file_name: name,
        content_type: "text/plain",
        size_bytes: 1024,
        content_hash: `h${i}`,
      })),
      dataset_total_bytes: files.length * 1024,
      scripts: { status: "unavailable", findings: [] },
      tools: ["sandbox filesystem (/work, /out)"],
      mcp_servers: [],
      network: { mode: "default_deny", allow: [] },
      injected_secrets: ["ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN"],
      provider: { name: "unassigned", rootless: false },
      resource_limits: {
        vcpu: 2,
        memory_bytes: 4 * 1024 ** 3,
        disk_bytes: 4 * 1024 ** 3,
        max_pids: 256,
        max_open_files: 1024,
        wall_clock_soft_seconds: 600,
        wall_clock_hard_seconds: 900,
        artifact_total_bytes: 100 << 20,
        artifact_file_bytes: 25 << 20,
        token_budget: { max_input_tokens: 300000, max_output_tokens: 60000 },
      },
    },
  };
}

function stubPlatform(
  initial: PreflightResponse = summary("hash-one", ["rows.csv"]),
  criteria: { id: string; text: string; source: "user"; confirmed_at: string | null }[] = [
    { id: "c1", text: "沒有重複的列", source: "user", confirmed_at: "2026-08-01T00:00:00Z" },
  ],
) {
  const calls: { url: string; body?: string }[] = [];
  let current = initial;
  let refusal = "";
  let runStatus = 0;
  let runBody: unknown = undefined;
  let skillStatus = 0;
  let testCaseStatus = 0;
  let preflightStatus = 0;
  let testCaseSkill = SKILL;
  const json = (body: unknown, status = 200) =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      }),
    );

  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, body: init?.body as string | undefined });
    if (url.endsWith("/me")) return json(platformResponse("/me").body);
    if (url.endsWith("/versions")) return json(VERSIONS);
    if (url.includes(`/api/skills/${SKILL}`)) {
      if (skillStatus) return json({ error: "skill failed" }, skillStatus);
      return json({ skill_id: SKILL, name: "CSV 清理", summary: "整理 CSV。" });
    }
    if (url.includes(`/test-cases/${TEST_CASE}`)) {
      if (testCaseStatus) return json({ error: "test case failed" }, testCaseStatus);
      return json({
        test_case_id: TEST_CASE,
        skill_id: testCaseSkill,
        name: "去重複列",
        user_prompt: "把重複的列去掉。",
        acceptance_criteria: criteria,
        simulated_user_facts: [],
        created_at: "2026-08-01T00:00:00Z",
        updated_at: "2026-08-01T00:00:00Z",
      });
    }
    if (url.includes("/runs/preflight/confirm")) {
      const sent = JSON.parse(String(init?.body)) as { summary_hash: string };
      return sent.summary_hash === current.summary_hash
        ? json({ confirmed: true, summary_hash: sent.summary_hash }, 201)
        : json({ error: "權限摘要在你確認之前已經變了；請看過重新讀取的摘要後再確認一次。" }, 422);
    }
    if (url.includes("/runs/preflight"))
      return preflightStatus
        ? json({ error: "Skill Hub is in a closed beta" }, preflightStatus)
        : json(current);
    if (url.includes("/runs")) {
      if (refusal) return json({ error: refusal }, 422);
      if (runStatus) return json(runBody ?? { error: "run failed" }, runStatus);
      const sent = JSON.parse(String(init?.body)) as { confirmed_summary_hash: string };
      return sent.confirmed_summary_hash === current.summary_hash
        ? json({ run_id: RUN, status: "queued", provider: "unassigned" }, 201)
        : json({ error: "the permissions changed since it was confirmed" }, 422);
    }
    return json({ error: "not found" }, 404);
  });

  return {
    calls,
    changePermissions() {
      current = summary("hash-two", ["rows.csv", "extra.csv"]);
    },
    refuseWith(message: string) {
      refusal = message;
    },
    failSkill(status: number) {
      skillStatus = status;
    },
    failTestCase(status: number) {
      testCaseStatus = status;
    },
    failPreflight(status: number) {
      preflightStatus = status;
    },
    moveTestCaseTo(skillId: string) {
      testCaseSkill = skillId;
    },
    failRunWith(status: number, body?: unknown) {
      runStatus = status;
      runBody = body;
    },
  };
}

test("TEST-009 執行前確認要說出你正要跑的是哪一個小工具、哪一段題目", async () => {
  stubPlatform();
  await renderLab();
  await waitFor(() => text().includes("去重複列"));

  expect(text()).toContain("CSV 清理");
  expect(text()).toContain("去重複列");
  expect(text()).not.toContain("不會產生逐條判定");
});

test("TEST-009 沒有驗收條件的試跑紀錄會白跑，而這件事要在按下去之前說", async () => {
  stubPlatform(summary("hash-one", ["rows.csv"]), []);
  await renderLab();
  await waitFor(() => text().includes("去重複列"));

  expect(text()).toContain("不會產生逐條判定");
});

async function renderLab(
  search: { version: string | undefined; against?: string } = { version: VERSION },
  context = { skillId: SKILL, testCaseId: TEST_CASE },
) {
  const params = new URLSearchParams(
    Object.entries(search).filter(([, v]) => v !== undefined) as [string, string][],
  );
  const path = `/skills/${context.skillId}/test-cases/${context.testCaseId}/runs/new?${params.toString()}`;
  window.history.pushState({}, "", path);
  await act(async () => {
    root = createRoot(container);
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
  });
  await act(async () => {
    await router.navigate({
      to: "/skills/$skillId/test-cases/$testCaseId/runs/new",
      params: context,
      search,
    });
  });
  await waitFor(() => container.querySelector("[data-loading]") === null);
}

const UUID_CONTEXT = {
  skillId: "aaaaaa11-1111-4111-8111-111111111111",
  versionId: "bbbbbb22-2222-4222-8222-222222222222",
  testCaseId: "cccccc33-3333-4333-8333-333333333333",
};

function stubUuidPlatform(responseIds = UUID_CONTEXT) {
  const fixture = stubPlatform();
  const server = globalThis.fetch;
  const ids = [
    [SKILL, UUID_CONTEXT.skillId, responseIds.skillId],
    [VERSION, UUID_CONTEXT.versionId, responseIds.versionId],
    [TEST_CASE, UUID_CONTEXT.testCaseId, responseIds.testCaseId],
  ] as const;
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const request = ids.reduce(
      (url, [base, canonical]) => url.replaceAll(canonical, base),
      String(input).toLowerCase(),
    );
    const response = await server(request, init);
    const body = ids.reduce(
      (json, [base, , returned]) => json.replaceAll(base, returned),
      await response.text(),
    );
    return new Response(body, { status: response.status, headers: response.headers });
  });
  return fixture;
}

test.each([
  ["uppercase route", UUID_CONTEXT, true],
  [
    "uppercase Skill evidence",
    { ...UUID_CONTEXT, skillId: UUID_CONTEXT.skillId.toUpperCase() },
    false,
  ],
  [
    "uppercase Version evidence",
    { ...UUID_CONTEXT, versionId: UUID_CONTEXT.versionId.toUpperCase() },
    false,
  ],
] as const)(
  "preflight accepts case-equivalent identity with %s",
  async (_name, response, uppercase) => {
    const fixture = stubUuidPlatform(response);
    await renderLab(
      { version: uppercase ? UUID_CONTEXT.versionId.toUpperCase() : UUID_CONTEXT.versionId },
      {
        skillId: uppercase ? UUID_CONTEXT.skillId.toUpperCase() : UUID_CONTEXT.skillId,
        testCaseId: uppercase ? UUID_CONTEXT.testCaseId.toUpperCase() : UUID_CONTEXT.testCaseId,
      },
    );
    expect(container.querySelector(".preflight-facts")).not.toBeNull();
    expect(confirmButton()).toBeDefined();
    expect(text()).not.toContain("不相符");
    expect(text()).not.toContain("不屬於這個小工具");
    expect(fixture.calls.filter((call) => call.body !== undefined)).toEqual([]);
  },
);

for (const [status, outcome, action] of [
  [201, "試跑紀錄已建立。", undefined],
  [500, "無法確認試跑是否已開始。", "核對後仍要再次開始試跑"],
] as const) {
  test.each(["skill", "version", "test case"])(
    `case-only %s navigation retains a ${status} Run creation outcome`,
    async (part) => {
      const fixture = stubUuidPlatform();
      if (status === 500) fixture.failRunWith(500);
      await renderLab({ version: UUID_CONTEXT.versionId }, UUID_CONTEXT);
      await clickConfirm();
      await waitFor(() => text().includes(outcome));
      await act(async () => {
        await router.navigate({
          to: "/skills/$skillId/test-cases/$testCaseId/runs/new",
          params: {
            skillId: part === "skill" ? UUID_CONTEXT.skillId.toUpperCase() : UUID_CONTEXT.skillId,
            testCaseId:
              part === "test case"
                ? UUID_CONTEXT.testCaseId.toUpperCase()
                : UUID_CONTEXT.testCaseId,
          },
          search: {
            version:
              part === "version" ? UUID_CONTEXT.versionId.toUpperCase() : UUID_CONTEXT.versionId,
          },
        });
      });
      await waitFor(() => container.querySelector("[data-loading]") === null);
      expect(text()).toContain(outcome);
      expect(text()).not.toContain("這是先前選擇版本的建立結果");
      expect(fixture.calls.filter((call) => call.body !== undefined)).toHaveLength(2);
      expect(confirmButton()?.textContent).toBe(action);
    },
  );
}

const text = () => container.textContent ?? "";

function waitFor(done: () => boolean, timeoutMs = DEFAULT_WAIT_MS) {
  return pollUntil(done, () => container.textContent, timeoutMs);
}

function versionSelect(): HTMLSelectElement {
  const select = container.querySelector<HTMLSelectElement>("select");
  if (!select) throw new Error(`no version picker; DOM was:\n${container.textContent}`);
  return select;
}

async function pickVersion(versionId: string) {
  const select = versionSelect();
  const setValue = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!;
  await act(async () => {
    setValue.call(select, versionId);
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

function confirmButton(): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll("button")).find((b) =>
    b.textContent?.includes("開始試跑"),
  );
}

async function clickConfirm() {
  await waitFor(() => confirmButton() !== undefined);
  await act(async () => confirmButton()!.click());
}

test("02:TEST-005 the summary discloses every required item before the run starts", async () => {
  stubPlatform();
  await renderLab();

  const limits = container.textContent ?? "";
  if (!/vCPU\s*2(?!\s*秒)/.test(limits)) {
    throw new Error(`vCPU is not rendered as a bare count: ${limits}`);
  }
  if (!/時間上限\s*900\s*秒/.test(limits)) {
    throw new Error(`the hard wall clock is not rendered in seconds: ${limits}`);
  }

  const text = container.textContent ?? "";
  for (const label of [
    "Dataset",
    "Script",
    "工具",
    "MCP Server",
    "網路",
    "Secrets",
    "Provider",
    "資源上限",
  ]) {
    expect(text).toContain(label);
  }
  expect(text).toContain("rows.csv");
  expect(text).toContain("MCP Server");
  expect(text).toContain("無");
  expect(text).toContain("ANTHROPIC_AUTH_TOKEN");
  expect(text).toContain("暫存檔（/work、/out、/tmp）計入記憶體上限。");
  expect(text).not.toContain("sk-");
});

test("02:TEST-005 the fields inside summary_hash are all on screen, the quiet ones behind a disclosure", async () => {
  stubPlatform();
  await renderLab();

  const details = container.querySelector("details");
  expect(details, `no disclosure; DOM was:\n${container.textContent}`).not.toBeNull();
  const text = details?.textContent ?? "";
  expect(text).toContain("256");
  expect(text).toContain("1024");
  expect(text).toContain("100.0 MB");
  expect(text).toContain("25.0 MB");
  expect(text).toContain("600 秒");
  expect(text).toContain("rootless：否");
  expect(text).toContain("未測量");
});

test("PDM-005 §5.3 the pre-run screen shows an estimated cost range, labelled as an estimate", async () => {
  stubPlatform();
  await renderLab();

  const text = container.textContent ?? "";
  expect(text).toContain("預估點數");
  expect(text).toContain("估計值");
  expect(text).toContain("13 – 390 點");
  expect(text).not.toContain("US$");
  expect(text).not.toContain("$0.");
});

test("04 \u4e59-2 every resource ceiling is guarded, not only the four measured in bytes", async () => {
  const zeroed = summary("hash-zero", ["rows.csv"]);
  zeroed.summary.resource_limits = {
    vcpu: 0,
    memory_bytes: 0,
    disk_bytes: 0,
    max_pids: 0,
    max_open_files: 0,
    wall_clock_soft_seconds: 0,
    wall_clock_hard_seconds: 0,
    artifact_total_bytes: 0,
    artifact_file_bytes: 0,
    token_budget: { max_input_tokens: 0, max_output_tokens: 0 },
  };
  stubPlatform(zeroed);
  await renderLab();
  await waitFor(() => (container.textContent ?? "").includes("\u8cc7\u6e90\u4e0a\u9650"));

  const details = container.querySelector("details");
  if (details) details.open = true;

  const text = container.textContent ?? "";
  const refused = text.split("\u4f3a\u670d\u5668\u56de\u5831 0").length - 1;
  if (refused !== 12) {
    throw new Error(
      `${refused} of 12 ceiling renderings refused a zero; the rest printed it.\nDOM: ${text}`,
    );
  }
});

test("02:TEST-005 confirming sends the hash that was shown, then starts the run", async () => {
  const platform = stubPlatform();
  await renderLab();

  await clickConfirm();
  await waitFor(() => text().includes(RUN));

  const confirm = platform.calls.find((c) => c.url.includes("/preflight/confirm"));
  expect(confirm?.body).toContain("hash-one");
  const started = platform.calls.find((c) => c.url.endsWith("/runs"));
  expect(started?.body).toContain("hash-one");
  const result = Array.from(container.querySelectorAll('[role="status"]')).find((node) =>
    node.textContent?.includes("試跑紀錄已建立"),
  );
  const resultLink = Array.from(container.querySelectorAll("a")).find((link) =>
    link.textContent?.includes("查看這次試跑的進度與結果"),
  );
  expect(result?.textContent).toContain("試跑紀錄已建立");
  expect(resultLink?.getAttribute("href")).toBe(`/runs/${RUN}`);
  expect(document.activeElement).toBe(resultLink);
  expect(container.querySelector(`a[href^="/runs/${RUN}/compare"]`)).toBeNull();
});

for (const [owner, key, endpoint, waiting] of [
  ["summary", queryKeys.lab.preflight(SKILL, VERSION, TEST_CASE), "/runs/preflight?", "權限摘要"],
  ["test case", queryKeys.testCases.detail(TEST_CASE), `/test-cases/${TEST_CASE}`, "測試題脈絡"],
  ["versions", queryKeys.skills.versions(SKILL), "/versions", "這個版本"],
] as const) {
  test.each([false, true])(
    `a cached ${owner} being rechecked cannot authorize a Run; paused: %s`,
    async (paused) => {
      const platform = stubPlatform();
      await renderLab();
      await waitFor(() => Boolean(confirmButton()));
      platform.changePermissions();
      const server = globalThis.fetch;
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
        if (String(input).includes(endpoint) && !init?.method) await gate;
        return server(input, init);
      });
      try {
        if (paused) onlineManager.setOnline(false);
        await act(async () => {
          void queryClient.refetchQueries({ queryKey: key, exact: true });
        });
        await waitFor(
          () => queryClient.getQueryState(key)?.fetchStatus === (paused ? "paused" : "fetching"),
        );
        await waitFor(() =>
          text().includes(
            paused ? "等待連線" : owner === "versions" ? "正在確認" : `載入${waiting}中`,
          ),
        );
        expect(container.querySelector(".preflight-facts")).toBeNull();
        expect(confirmButton()).toBeUndefined();
        expect(platform.calls.filter((call) => call.body !== undefined)).toEqual([]);
        release();
        onlineManager.setOnline(true);
        await waitFor(() => text().includes("extra.csv") && Boolean(confirmButton()));
        await clickConfirm();
        await waitFor(() => text().includes("試跑紀錄已建立。"));
        expect(
          platform.calls
            .filter((call) => call.body !== undefined)
            .map((call) => JSON.parse(call.body!)),
        ).toEqual([
          { version_id: VERSION, test_case_id: TEST_CASE, summary_hash: "hash-two" },
          { version_id: VERSION, test_case_id: TEST_CASE, confirmed_summary_hash: "hash-two" },
        ]);
      } finally {
        release();
        onlineManager.setOnline(true);
        await waitFor(() => queryClient.isFetching() === 0);
      }
    },
  );
}

test("EVAL-003 a rerun of an improved version offers the comparison with the run it came from", async () => {
  stubPlatform();
  await renderLab({ version: VERSION, against: "run-before" });

  await clickConfirm();
  await waitFor(() => text().includes(RUN));

  const compare = Array.from(container.querySelectorAll("a")).find((link) =>
    link.textContent?.includes("和改版前的那次試跑逐條比較"),
  );
  expect(compare?.getAttribute("href")).toBe(`/runs/${RUN}/compare?against=run-before`);
});

test("02:TEST-005 a permission change forces a fresh confirmation instead of reusing the old one", async () => {
  const platform = stubPlatform();
  await renderLab();

  platform.changePermissions();

  await clickConfirm();
  await waitFor(() => text().includes("這次試跑沒有開始"));
  expect(container.textContent).toContain(
    "這次試跑沒有開始：權限摘要在你確認之前已經變了；請看過重新讀取的摘要後再確認一次。",
  );
  expect(platform.calls.some((c) => c.url.endsWith("/runs"))).toBe(false);
  expect(container.textContent).toContain("extra.csv");
  expect(document.activeElement).toBe(
    container.querySelector('[aria-label="試跑建立結果"] [role="alert"]'),
  );

  await clickConfirm();
  await waitFor(() => text().includes(RUN));
  const sent = platform.calls.filter((c) => c.url.endsWith("/runs")).map((c) => c.body ?? "");
  expect(sent).toHaveLength(1);
  expect(sent[0]).toContain("hash-two");
});

test("04 丙-14 the version comes from a picker, and a ?version= link is what it opens on", async () => {
  const platform = stubPlatform();
  await renderLab();
  await waitFor(() => text().includes("v2（最新）"));

  expect(versionSelect().value).toBe(VERSION);
  expect(container.textContent).toContain("v2（最新）");
  expect(container.textContent).toContain("v1");

  await pickVersion(OLDER_VERSION);
  await waitFor(() =>
    platform.calls.some(
      (c) => c.url.includes("/runs/preflight") && c.url.includes(`version_id=${OLDER_VERSION}`),
    ),
  );
  expect(versionSelect().value).toBe(OLDER_VERSION);
});

test("the preflight workbench returns to the exact 測試題 and selected version", async () => {
  stubPlatform();
  await renderLab();
  const expected = `/lab/test-cases/${TEST_CASE}?version=${encodeURIComponent(VERSION)}`;
  await waitFor(() =>
    Array.from(container.querySelectorAll("a")).some(
      (link) => link.textContent === "驗證" && link.getAttribute("href") === expected,
    ),
  );

  const validation = Array.from(container.querySelectorAll("a")).find(
    (link) => link.textContent === "驗證",
  );
  expect(validation?.getAttribute("href")).toBe(expected);
});

test("changing the preflight version persists the complete run context in the URL", async () => {
  stubPlatform();
  await renderLab();
  await waitFor(
    () =>
      versionSelect().value === VERSION &&
      router.state.location.search.version === VERSION &&
      text().includes("v2（最新）"),
  );

  await pickVersion(OLDER_VERSION);
  await waitFor(() => router.state.location.search.version === OLDER_VERSION);
  expect(router.state.location.pathname).toBe(`/skills/${SKILL}/test-cases/${TEST_CASE}/runs/new`);
  expect(router.state.location.search).toEqual({ version: OLDER_VERSION });
});

test("04 丙-14 with no version in the URL the page asks for one instead of demanding an id", async () => {
  const platform = stubPlatform();
  await renderLab({ version: undefined });

  await waitFor(() => (container.textContent ?? "").includes("請先選擇小工具 Version"));
  expect(platform.calls.some((c) => c.url.includes("version_id=&"))).toBe(false);

  await pickVersion(VERSION);
  await waitFor(() => (container.textContent ?? "").includes("rows.csv"));
  expect(container.textContent).toContain("rows.csv");
});

test("the legacy run address preserves its object context in the canonical preflight URL", async () => {
  stubPlatform();
  window.history.pushState(
    {},
    "",
    `/lab/run?skill=${SKILL}&version=${VERSION}&test_case=${TEST_CASE}`,
  );
  await act(async () => {
    root = createRoot(container);
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
  });
  await act(async () => {
    await router.navigate({
      to: "/lab/run",
      search: { skill: SKILL, version: VERSION, test_case: TEST_CASE },
    });
  });

  await waitFor(
    () => router.state.location.pathname === `/skills/${SKILL}/test-cases/${TEST_CASE}/runs/new`,
  );
  expect(router.state.location.search).toEqual({ version: VERSION });
});

test("SEC-002 gate B: an exhausted allowance is not reported as a permission change", async () => {
  const platform = stubPlatform();
  await renderLab();
  platform.refuseWith(
    "5 runs a day is the limit; it resets 24 hours after your earliest run today",
  );

  await clickConfirm();

  await waitFor(() => text().includes("這次試跑沒有開始"));
  expect(container.textContent).toContain("resets 24 hours after");
  expect(container.textContent).not.toContain("權限內容已變更");
});

test("02:RUN-003 the token ceiling says what it depends on, not just a number", async () => {
  stubPlatform();
  await renderLab();

  const text = container.textContent ?? "";
  expect(text).toContain("300000");
  expect(text).toContain("取決於每一輪的工具呼叫次數");
  expect(text).toContain("5 輪");
  expect(text).toContain("15 輪");
});

test("04 丙-148 exact 小工具 read failure says so instead of claiming the 小工具 is absent", async () => {
  const platform = stubPlatform();
  platform.failSkill(500);
  await renderLab();

  await waitFor(() => text().includes("讀取失敗"));
  expect(text()).toContain("暫時無法讀取這個小工具");
  expect(text()).not.toContain("不在你的清單裡");
});

test("04 丙-148 exact 小工具 read failure on 401 says login, not a raw message", async () => {
  const platform = stubPlatform();
  platform.failSkill(401);
  await renderLab();

  await waitFor(() => text().includes("需要登入"));
});

test("a mismatched 測試題 stops before requesting a preflight summary", async () => {
  const platform = stubPlatform();
  platform.moveTestCaseTo(OTHER_SKILL);
  await renderLab();
  await waitFor(() => text().includes("小工具與測試題不相符"));

  expect(platform.calls.some((call) => call.url.includes("/runs/preflight"))).toBe(false);
  expect(confirmButton()).toBeUndefined();
  expect(text()).toContain("平台沒有讀取權限摘要，也不會開始試跑");
  expect(container.querySelector('select[id^="skill-version-"]')).toBeNull();
  expect(text()).not.toContain("小工具 Version");
});

test("an unknown Version stops before requesting a preflight summary", async () => {
  const platform = stubPlatform();
  await renderLab({ version: UNKNOWN_VERSION });
  await waitFor(() => text().includes("Version 不屬於這個小工具"));

  expect(
    platform.calls.some((call) => {
      const url = new URL(call.url, "http://localhost");
      return (
        url.pathname.endsWith("/runs/preflight") &&
        url.searchParams.get("version_id") === UNKNOWN_VERSION
      );
    }),
  ).toBe(false);
  expect(confirmButton()).toBeUndefined();
});

test("04 丙-148 testCase read failure says so, not 讀不到名稱", async () => {
  const platform = stubPlatform();
  platform.failTestCase(500);
  await renderLab();

  await waitFor(() => text().includes("讀取失敗"));
  expect(text()).toContain("無法讀取測試題");
  expect(text()).not.toContain("讀不到名稱");
});

test("04 丙-144 an account that reaches the confirm button is not told an invite rule that no longer applies to it", async () => {
  stubPlatform();
  await renderLab();

  await waitFor(() => confirmButton() !== undefined);
  expect(text()).not.toContain("封測邀請");
});

test("04 丙-144 a 403 on run-start says no invite, not the raw server message", async () => {
  const platform = stubPlatform();
  platform.failRunWith(403, { error: "closed beta" });
  await renderLab();

  await clickConfirm();

  await waitFor(() => text().includes("這個帳號還沒有封測邀請"));
  expect(text()).not.toContain("closed beta");
});

test("an uninvited account is told at the preflight summary, before confirming anything", async () => {
  const platform = stubPlatform();
  platform.failPreflight(403);
  await renderLab();

  await waitFor(() => text().includes("這個帳號還沒有封測邀請，所以不能試跑"));
  expect(text()).not.toContain("暫時無法讀取權限摘要");
  expect(text()).not.toContain("closed beta");
  expect(confirmButton()).toBeUndefined();
  expect(
    Array.from(document.querySelectorAll("button")).some((b) => b.textContent?.includes("再試")),
  ).toBe(false);
  expect(platform.calls.some((call) => call.url.includes("/runs/preflight/confirm"))).toBe(false);
});

test("a preflight for a version or test case that is gone offers the list, not a retry", async () => {
  const platform = stubPlatform();
  platform.failPreflight(404);
  await renderLab();

  await waitFor(() => text().includes("找不到這個小工具版本或測試題"));
  expect(text()).not.toContain("暫時無法讀取權限摘要");
  expect(
    Array.from(document.querySelectorAll("button")).some((b) => b.textContent?.includes("再試")),
  ).toBe(false);
  expect(document.querySelector('[role="alert"] a[href="/lab/test-cases"]')).not.toBeNull();
  expect(confirmButton()).toBeUndefined();
});

test("a preflight that fails for a while still offers a retry", async () => {
  const platform = stubPlatform();
  platform.failPreflight(503);
  await renderLab();

  await waitFor(() => text().includes("暫時無法讀取權限摘要"));
  expect(
    Array.from(document.querySelectorAll("button")).some((b) => b.textContent === "再試一次"),
  ).toBe(true);
});

test.each([
  ["missing criteria", { acceptance_criteria: undefined }],
  ["another Test Case", { test_case_id: OTHER_SKILL }],
  ["unreadable simulated user", { simulated_user_facts: { unavailable: true } }],
] as const)(
  "preflight treats %s as an unreadable Test Case before offering confirmation",
  async (_name, patch) => {
    const platform = stubPlatform();
    const server = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      const response = await server(input, init);
      if (String(input).endsWith(`/test-cases/${TEST_CASE}`))
        return new Response(JSON.stringify({ ...(await response.json()), ...patch }));
      return response;
    });
    await renderLab();
    await waitFor(() => text().includes("無法讀取測試題"));
    expect(confirmButton()).toBeUndefined();
    expect(platform.calls.some((call) => call.url.includes("/runs/preflight"))).toBe(false);
  },
);

test("a 503 on run-start leaves the outcome unconfirmed without exposing the server message", async () => {
  const platform = stubPlatform();
  platform.failRunWith(503, { error: "sandbox pool temporarily unavailable" });
  await renderLab();

  await clickConfirm();

  await waitFor(
    () => container.querySelector('[aria-label="試跑建立結果"] [role="alert"]') !== null,
  );
  expect(text()).toContain("無法確認試跑是否已開始。");
  expect(text()).not.toContain("這次試跑沒有開始");
  expect(text()).not.toContain("temporarily unavailable");
});

test("a 503 the platform answered with dispatch_halted says the run did not start", async () => {
  const platform = stubPlatform();
  platform.failRunWith(503, { error: "server words", reason: "dispatch_halted" });
  await renderLab();

  await clickConfirm();

  await waitFor(() => text().includes("平台暫停派送新的試跑"));
  expect(text()).toContain("沒有用到額度");
  expect(text()).not.toContain("無法確認試跑是否已開始");
  expect(text()).not.toContain("server words");
  expect(text()).not.toContain("查看試跑紀錄");
});

test("04 丙-143 a 404 on run-start says the skill version or test case is gone", async () => {
  const platform = stubPlatform();
  platform.failRunWith(404, { error: "run not found" });
  await renderLab();

  await clickConfirm();

  await waitFor(() => text().includes("找不到"));
  expect(text()).not.toContain("run not found");
});

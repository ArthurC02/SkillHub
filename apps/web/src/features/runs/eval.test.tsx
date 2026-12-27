import { StrictMode, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { queryClient } from "../../core/api/queryClient";
import { queryKeys } from "../../core/api/queryKeys";
import { EvaluationPanel } from "./evaluation/EvaluationPanel";
import { RunVerdict } from "./components/RunVerdict";
import type { Evaluation, ImprovementSuggestion, SuggestionDiff } from "./evaluation.service";
import { DEFAULT_WAIT_MS, pollUntil } from "../../testing/poll";
import { RUNS } from "../../testing/fixtures/platform";

let container: HTMLDivElement;
let root: Root;
const scrollIntoView = HTMLElement.prototype.scrollIntoView;

test("an apply receipt invalidates the requested version cache despite UUID case differences", async () => {
  stubPlatform({ evaluated: true, accepted: true });
  const requestedSkill = "AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE";
  const returnedSkill = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
  const originalFetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await originalFetch(input, init);
    const url = String(input);
    if (url.endsWith(`/runs/${RUN}`) || url.includes("/versions/from-suggestions")) {
      return json(
        {
          ...(await response.json()),
          skill_id: url.endsWith(`/runs/${RUN}`) ? requestedSkill : returnedSkill,
        },
        response.status,
      );
    }
    return response;
  });
  queryClient.setQueryData(queryKeys.skills.versions(requestedSkill), { versions: [] });
  queryClient.setQueryData(queryKeys.skills.versions(returnedSkill), { versions: [] });
  await applyAccepted();
  expect(queryClient.getQueryState(queryKeys.skills.versions(requestedSkill))?.isInvalidated).toBe(
    true,
  );
});

function json(body: unknown, status = 200) {
  return Promise.resolve(
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }),
  );
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  HTMLElement.prototype.scrollIntoView = vi.fn();
  queryClient.clear();
  setSearch({});
  navigations.length = 0;
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  vi.useRealTimers();
  container.remove();
  vi.unstubAllGlobals();
  if (scrollIntoView) HTMLElement.prototype.scrollIntoView = scrollIntoView;
  else delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
});

test("a terminal run polls evaluation from 404 through pending to completed", async () => {
  vi.useFakeTimers();
  let calls = 0;
  const json = (body: unknown, status = 200) =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      }),
    );
  vi.stubGlobal("fetch", (input: string) => {
    const url = String(input);
    if (url.includes("/evaluation/revisions")) return json({ revisions: [] });
    if (url.includes("/evaluation")) {
      calls++;
      if (calls === 1) return json({ error: "not found" }, 404);
      if (calls === 2)
        return json({
          ...evaluation,
          status: "pending",
          overall: "undetermined",
          summary: "poll pending",
        });
      return json({ ...evaluation, status: "completed", summary: "poll complete" });
    }
    return json({ error: "not found" }, 404);
  });

  await act(async () => {
    root = createRoot(container);
    root.render(
      <QueryClientProvider client={queryClient}>
        <EvaluationPanel runId={RUN} runStatus="succeeded" />
      </QueryClientProvider>,
    );
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(calls).toBe(1);

  await act(async () => vi.advanceTimersByTimeAsync(3000));
  expect(calls).toBe(2);
  await act(async () => vi.advanceTimersByTimeAsync(3000));
  expect(calls).toBe(3);
  expect(queryClient.getQueryData(["evaluation", RUN, "current"])).toMatchObject({
    status: "completed",
    summary: "poll complete",
  });

  await act(async () => vi.advanceTimersByTimeAsync(6000));
  expect(calls).toBe(3);
});

test.each([
  [401, "not authenticated", "評估結果需要登入。"],
  [403, "forbidden", "暫時無法讀取評估結果"],
  [404, "not found", "暫時無法讀取評估結果"],
] as const)(
  "a pending evaluation stops polling after HTTP %s without inventing absence",
  async (status, error, message) => {
    vi.useFakeTimers();
    let calls = 0;
    const json = (body: unknown, status = 200) =>
      Promise.resolve(
        new Response(JSON.stringify(body), {
          status,
          headers: { "Content-Type": "application/json" },
        }),
      );
    vi.stubGlobal("fetch", (input: string) => {
      const url = String(input);
      if (url.includes("/evaluation/revisions")) return json({ revisions: [] });
      if (url.includes("/evaluation")) {
        calls++;
        if (calls === 1) return json({ ...evaluation, status: "pending", overall: "undetermined" });
        return json({ error }, status);
      }
      return json({ error: "not found" }, 404);
    });

    await act(async () => {
      root = createRoot(container);
      root.render(
        <QueryClientProvider client={queryClient}>
          <EvaluationPanel runId={RUN} runStatus="succeeded" />
        </QueryClientProvider>,
      );
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => vi.advanceTimersByTimeAsync(3000));
    expect(calls).toBe(2);

    await act(async () => vi.advanceTimersByTimeAsync(3000 * 5));
    expect(calls).toBe(2);
    expect(container.textContent).toContain(message);
    expect(container.textContent).not.toContain("未評估");
    expect(container.textContent).not.toContain("每 3 秒");
  },
);

test.each(["repeated failures", "mixed pending reads and failures"])(
  "a pending evaluation bounds %s and can be reread manually",
  async (scenario) => {
    vi.useFakeTimers();
    let calls = 0;
    let ready = false;
    vi.stubGlobal("fetch", (input: string) => {
      const url = String(input);
      if (url.includes("/evaluation/revisions")) return json({ revisions: [] });
      if (url.includes("/evaluation")) {
        calls++;
        if (ready) return json(evaluation);
        if (calls === 1 || (scenario === "mixed pending reads and failures" && calls % 2 === 1))
          return json({ ...evaluation, status: "pending", overall: "undetermined" });
        return json({ error: "service unavailable" }, 503);
      }
      return json({ error: "not found" }, 404);
    });
    await act(async () => {
      root = createRoot(container);
      root.render(
        <QueryClientProvider client={queryClient}>
          <EvaluationPanel runId={RUN} runStatus="succeeded" />
        </QueryClientProvider>,
      );
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => vi.advanceTimersByTimeAsync(3000 * 98));
    expect(calls).toBe(99);
    expect(container.textContent).not.toContain("已停止自動確認評估結果");
    await act(async () => vi.advanceTimersByTimeAsync(3000));
    expect(calls).toBe(100);
    await act(async () => vi.advanceTimersByTimeAsync(3000 * 200));
    expect(calls).toBe(100);
    expect(container.textContent).toContain("已停止自動確認評估結果");
    expect(container.textContent).not.toContain("狀態都還是「進行中」");
    ready = true;
    const retry = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "重新確認評估結果",
    );
    expect(retry).toBeDefined();
    await act(async () => {
      retry!.click();
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(calls).toBe(101);
    expect(container.textContent).toContain("任務判定：未符合");
    expect(container.textContent).not.toContain("已停止自動確認評估結果");
    await act(async () => vi.advanceTimersByTimeAsync(3000 * 5));
    expect(calls).toBe(101);
  },
);

test.each(["completed", "failed"] as const)(
  "a previously %s evaluation does not become absent or restart polling after 404",
  async (status) => {
    vi.useFakeTimers();
    queryClient.setQueryData(queryKeys.evaluation.revision(RUN, undefined), {
      ...evaluation,
      status,
    });
    let calls = 0;
    vi.stubGlobal("fetch", (input: string) => {
      if (String(input).includes("/evaluation/revisions")) return json({ revisions: [] });
      if (String(input).endsWith(`/runs/${RUN}/evaluation`)) calls++;
      return json({ error: "not found" }, 404);
    });
    await act(async () => {
      root = createRoot(container);
      root.render(
        <QueryClientProvider client={queryClient}>
          <EvaluationPanel runId={RUN} runStatus="succeeded" />
        </QueryClientProvider>,
      );
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(container.textContent).toContain("暫時無法讀取評估結果");
    expect(container.textContent).not.toContain("未評估");
    await act(async () => vi.advanceTimersByTimeAsync(3000 * 5));
    expect(calls).toBe(1);
  },
);

type LinkProps = {
  to: string;
  params?: Record<string, string>;
  search?: Record<string, string | undefined>;
  children?: unknown;
};

let search: Record<string, string | undefined> = {};
const navigations: Record<string, string | undefined>[] = [];

function setSearch(next: Record<string, string | undefined>) {
  search = next;
}

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, params, search: linkSearch, children }: LinkProps) => {
    const path = Object.entries(params ?? {}).reduce((acc, [k, v]) => acc.replace(`$${k}`, v), to);
    const query = new URLSearchParams(
      Object.entries(linkSearch ?? {}).filter((e): e is [string, string] => e[1] !== undefined),
    ).toString();
    return <a href={query ? `${path}?${query}` : path}>{children as never}</a>;
  },
  useSearch: () => search,
  useNavigate: () => (options: { search?: unknown }) => {
    const next =
      typeof options.search === "function"
        ? (options.search as (prev: typeof search) => typeof search)(search)
        : (options.search as typeof search);
    navigations.push({ ...next });
    return Promise.resolve();
  },
}));

const RUN = "9b1d4f2e-77c3-4a2b-8f10-3c9e5a6b7d20";
const SKILL = "11111111-1111-1111-1111-111111111111";
const TEST_CASE = "44444444-4444-4444-4444-444444444444";
const NEW_VERSION = "55555555-5555-5555-5555-555555555555";

const evaluation: Evaluation = {
  evaluation_id: "eval-1",
  run_id: RUN,
  status: "completed",
  overall: "not_met",
  summary: "產出的檔案缺少要求的欄位。",
  criterion_results: [
    {
      criterion_id: "c1",
      text: "輸出的 CSV 含有 email 欄位",
      result: "failed",
      source: "model",
      reason: "最終輸出的表頭沒有 email。",
      evidence: [
        {
          kind: "trace_event",
          trace_event_id: "0f0a1e6c-1c9a-4f8e-9a2b-1d5a2c7b3e01",
          occurred_at: "2026-08-16T09:12:04.002Z",
          available: false,
          excerpt: "header: name,phone",
          excerpt_truncated: true,
        },
        {
          kind: "agent_output",
          reattributed_from: "artifact",
          match: "normalized",
          available: true,
          excerpt: "已移除 email 欄位",
          excerpt_truncated: false,
        },
        {
          kind: "agent_output",
          match: "normalized",
          available: true,
          excerpt: "欄位：name, phone",
          excerpt_truncated: false,
        },
        {
          kind: "artifact",
          artifact_path: "out/cleaned.csv",
          match: "not_checked",
          available: true,
          excerpt: "cleaned.csv (2048 bytes, text/csv, sha256:dddd)",
          excerpt_truncated: false,
        },
      ],
    },
    {
      criterion_id: "c2",
      text: "沒有刪掉原始列",
      result: "undetermined",
      source: "rule",
      reason: "Trace 有缺漏，證據不足以判定。",
      evidence: [],
    },
    {
      criterion_id: "c3",
      text: "報告有貼出正文",
      result: "undetermined",
      source: "model",
      reason:
        "evidence_unverifiable: no trace event 0f0a... was sent to the judge. " +
        "The judge's own reasoning was: the report quotes the body in full.",
      evidence: [],
    },
    {
      criterion_id: "c4",
      text: "輸出是 UTF-8",
      result: "passed",
      source: "model",
      reason: "檔頭沒有 BOM，內容可解碼。",
      evidence: [
        {
          kind: "agent_output",
          match: "exact",
          available: true,
          excerpt: "encoding: utf-8",
          excerpt_truncated: false,
        },
      ],
    },
  ],
  deterministic_findings: [
    {
      category: "activation",
      severity: "warning",
      message: "沒有出現小工具啟用事件。",
      evidence: [
        {
          kind: "trace_event",
          match: "not_found",
          available: true,
          excerpt: "skill_activated",
          excerpt_truncated: false,
        },
      ],
    },
  ],
  judge_model: "gpt-6-sol",
  judge_prompt_version: "judge-2026-08-17",
  evidence_complete: false,
  cost: {
    evaluation_credits: 28,
    source: "gateway",
    note: "權威數字是閘道對這個 evaluation_id 的 per-key 實付。",
  },
  evaluated_at: "2026-08-17T02:00:00Z",
  superseded_at: null,
};

const suggestion: ImprovementSuggestion = {
  suggestion_id: "s1",
  category: "skill",
  problem: "SKILL.md 沒有交代輸出欄位。",
  evidence: [],
  target_path: "SKILL.md",
  expected_impact: "模型會照著列出的欄位輸出。",
  decision: "pending",
};

const suggestion2: ImprovementSuggestion = {
  suggestion_id: "s2",
  category: "runtime",
  problem: "宣告的 runtime 版本與實際不符。",
  evidence: [],
  target_path: "SKILL.md",
  expected_impact: "Agent 會在正確的 runtime 上啟用這個小工具。",
  decision: "pending",
};

const blockedDiff: SuggestionDiff = {
  target_path: "SKILL.md",
  applicable: false,
  blocked_reason: "target_changed",
};

function stubPlatform(options: {
  evaluated: boolean;
  pending?: boolean;
  accepted?: boolean;
  testCase?: boolean;
  injectionCheck?: "flagged" | "clear" | "unchecked";
}) {
  const json = (body: unknown, status = 200) =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      }),
    );

  vi.stubGlobal("fetch", (input: string) => {
    const url = String(input);
    if (url.endsWith("/runs/" + RUN)) {
      return json({
        ...RUNS.runs[0],
        run_id: RUN,
        skill_id: SKILL,
        skill_version_id: "22222222-2222-2222-2222-222222222222",
        test_case_snapshot_id: "33333333-3333-3333-3333-333333333333",
        test_case_id: options.testCase === false ? undefined : TEST_CASE,
      });
    }
    if (!options.evaluated) return json({ error: "not found" }, 404);
    if (url.includes("/versions/from-suggestions")) {
      return json(
        {
          skill_id: SKILL,
          version_id: NEW_VERSION,
          version_number: 3,
          content_hash: "sha256:aaaa",
          duplicate: false,
          applied_suggestion_ids: ["s1"],
          rejected_suggestions: [],
        },
        201,
      );
    }
    if (url.includes("/evaluation/revisions")) return json({ revisions: [] });
    if (url.includes("/evaluation"))
      return json(
        options.pending
          ? { ...evaluation, status: "pending", overall: "undetermined", evaluated_at: null }
          : options.injectionCheck
            ? { ...evaluation, injection_check: { status: options.injectionCheck } }
            : evaluation,
      );
    if (url.includes("/suggestions/s1/diff")) return json(blockedDiff);
    if (url.includes("/suggestions"))
      return json({
        evaluation_id: "eval-1",
        suggestions: [
          options.accepted ? { ...suggestion, decision: "accepted" } : suggestion,
          suggestion2,
        ],
      });
    return json({ error: "not found" }, 404);
  });
}

async function applyAccepted() {
  await render("succeeded");
  await waitFor(() => (container.textContent ?? "").includes("建立新版本"));
  const apply = Array.from(container.querySelectorAll("button")).find((b) =>
    (b.textContent ?? "").includes("建立新版本"),
  );
  expect(apply?.disabled).toBe(false);
  await act(async () => apply?.click());
  await waitFor(() => (container.textContent ?? "").includes("已建立新版本"));
}

function rerunLink(): HTMLAnchorElement | undefined {
  return Array.from(container.querySelectorAll("a")).find((a) =>
    a.getAttribute("href")?.startsWith(`/skills/${SKILL}/test-cases/`),
  );
}

async function render(runStatus: string) {
  await act(async () => {
    root = createRoot(container);
    root.render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <EvaluationPanel runId={RUN} runStatus={runStatus} />
        </QueryClientProvider>
      </StrictMode>,
    );
  });
  await waitFor(() => container.querySelector("[data-loading]") === null);
}

function waitFor(done: () => boolean, timeoutMs = DEFAULT_WAIT_MS) {
  return pollUntil(done, () => container.textContent, timeoutMs);
}

test("a succeeded run whose task failed reads as 執行完成 plus 未符合, never as a pass", async () => {
  stubPlatform({ evaluated: true });
  await render("succeeded");

  const text = container.textContent ?? "";
  expect(text).toContain("執行完成");
  expect(text).toContain("任務判定");
  expect(text).toContain("未符合");
  expect(text).toContain("未通過");
  expect(text).toContain("無法判斷");
  expect(text).toContain("模型評估");
  expect(text).toContain("規則判定");
  expect(text).toContain("材料不完整");
  expect(
    Array.from(container.querySelectorAll(".notice-warning")).some((notice) =>
      notice.textContent?.includes("材料不完整"),
    ),
  ).toBe(true);
});

test.each([
  ["flagged", true, "注入檢查：輸出裡有疑似對評審下指令的文字"],
  ["clear", false, "注入檢查：沒有發現對評審下指令的文字"],
  ["unchecked", false, "注入檢查：這次沒有回答，結果不明"],
] as const)(
  "an injection check that answered %s is reported beside the verdict",
  async (status, warns, line) => {
    stubPlatform({ evaluated: true, injectionCheck: status });
    await render("succeeded");

    const text = container.textContent ?? "";
    expect(text).toContain("任務判定：未符合");
    expect(text).toContain(line);
    const warned = Array.from(container.querySelectorAll(".notice-warning")).some((notice) =>
      notice.textContent?.includes("疑似對評審下指令"),
    );
    expect(warned).toBe(warns);
  },
);

test("an evaluation without an injection check says nothing about one", async () => {
  stubPlatform({ evaluated: true });
  await render("succeeded");

  await waitFor(() => (container.textContent ?? "").includes("任務判定"));
  expect(container.textContent).not.toContain("注入檢查");
  expect(container.textContent).not.toContain("對評審下指令");
});

test.each([
  ["met", "符合", "badge badge-positive", "依這個 Run 當時的驗收條件判定為符合。"],
  ["not_met", "未符合", "badge badge-danger", "依這個 Run 當時的驗收條件判定為未符合。"],
  [
    "partially_met",
    "部分符合",
    "badge badge-warning",
    "部分驗收條件通過,部分沒有;逐條結果在這個 Run 的評估頁面。",
  ],
])("a %s verdict keeps its completed-result role", async (value, label, className, note) => {
  await act(async () => {
    root = createRoot(container);
    root.render(<RunVerdict verdict={{ value, label, note }} />);
  });

  const verdict = container.querySelector(".badge");
  expect(verdict?.textContent).toContain(`任務判定：${label}`);
  expect(verdict?.className).toBe(className);
  expect(container.querySelector(".note")).toBeNull();
});

test.each([
  [
    "not_evaluated",
    "未評估",
    "這個 Run 還沒有任務判定。執行狀態說的是工作負載跑完了沒有,不是任務有沒有做到。",
  ],
  ["evaluating", "評估中", "判定還在產生。這一列的判定會變,執行狀態不會。"],
  [
    "evaluation_failed",
    "評估失敗",
    "判定沒有產生出來。**這不代表任務失敗**——沒有人判過,不是判過不合格。",
  ],
  ["undetermined", "無法判斷", "判定跑完了,而證據不足以下結論——這是判定的結果,不是判定沒跑。"],
  ["future_verdict", "平台尚未確認結果", "請開啟試跑結果查看平台的最新說明。"],
  ["constructor", "平台尚未確認結果", "請開啟試跑結果查看平台的最新說明。"],
  ["toString", "平台尚未確認結果", "請開啟試跑結果查看平台的最新說明。"],
  ["__proto__", "平台尚未確認結果", "請開啟試跑結果查看平台的最新說明。"],
])("a neutral %s verdict retains the platform explanation", async (value, label, note) => {
  await act(async () => {
    root = createRoot(container);
    root.render(<RunVerdict verdict={{ value, label, note }} />);
  });

  expect(container.querySelector(".badge")?.className).toBe("badge badge-unverified");
  expect(container.querySelector(".badge")?.textContent).toContain(`任務判定：${label}`);
  expect(container.querySelector(".note")?.textContent).toBe(note);
  expect(container.querySelector(".note")?.closest("details")).toBeNull();
});

test("a run with no evaluation says 未評估 and does not imply a pass", async () => {
  stubPlatform({ evaluated: false });
  await render("succeeded");

  const text = container.textContent ?? "";
  expect(text).toContain("未評估");
  expect(text).toContain("未評估不等於通過");
  expect(text).not.toContain("符合");
});

test("§2.12 a judge still running is 進行中, not a verdict — and says you may leave", async () => {
  stubPlatform({ evaluated: true, pending: true });
  await render("succeeded");

  const text = container.textContent ?? "";
  expect(text).toContain("評估進行中");
  expect(text).not.toContain("任務判定：");
  expect(text).toContain("平台自動處理判定");
  expect(text).toContain("關閉此頁不會取消平台上的評估");
  expect(text).not.toContain("evaluate_run");
  expect(text).toContain("沒有可顯示的中間進度");
  expect(container.querySelector(".notice time")).not.toBeNull();
  expect(text).not.toContain("未評估");
});

test("§2.12 未評估 stays 未評估 — a 404 is not evidence that a judge is coming", async () => {
  stubPlatform({ evaluated: false });
  await render("succeeded");

  const text = container.textContent ?? "";
  expect(text).toContain("未評估");
  expect(text).not.toContain("評估進行中");
  expect(text).toContain("每 3 秒再查一次");
});

test("expired evidence shows the excerpt kept at judgement time and says the original is gone", async () => {
  stubPlatform({ evaluated: true });
  await render("succeeded");

  const text = container.textContent ?? "";
  expect(text).toContain("原始資料已過期或已刪除");
  expect(container.querySelector("pre")?.textContent).toContain("header: name,phone");
  expect(text).toContain("摘要已截斷");
});

test("a citation says whether its quote was verified, and where it was filed", async () => {
  stubPlatform({ evaluated: true });
  await render("succeeded");
  const text = container.textContent ?? "";

  expect(text).toContain("Judge 原本標為");
  expect(text).toContain("標錯來源與捏造引文是兩件不同的事");
  expect(text).toContain("正規化後才比對得上");
  expect(text).toContain("沒有回驗任何引文");
  expect(rowFor("out/cleaned.csv")?.querySelector(".badge")?.textContent).toBe("未回驗引文");
  expect(text).toContain("還沒有記錄引文回驗結果");
});

function rowFor(needle: string): Element | undefined {
  return Array.from(container.querySelectorAll(".evidence-list > li")).find((li) =>
    (li.textContent ?? "").includes(needle),
  );
}

test("§2.13 引文回驗結果是徽章，解釋在清單層級只印一次", async () => {
  stubPlatform({ evaluated: true });
  await render("succeeded");

  const criteria = container.querySelector("ul.criterion-list")!;
  expect(
    Array.from(criteria.querySelectorAll(".evidence-list > li > .note > .badge")).map(
      (b) => b.textContent,
    ),
  ).toEqual(["回驗結果未記錄", "正規化後比對", "正規化後比對", "未回驗引文", "已逐字回驗"]);
  expect(rowFor("skill_activated")?.querySelector(".badge")?.textContent).toBe("找不到");

  const text = container.textContent ?? "";
  expect(occurrences(text, "需要正規化後才比對得上")).toBe(1);
  expect(occurrences(text, "沒有回驗任何引文")).toBe(1);
  expect(occurrences(text, "還沒有記錄引文回驗結果")).toBe(1);

  const findingLegend = container.querySelector(
    "ul.note + ul.finding-list",
  )!.previousElementSibling;
  expect(Array.from(findingLegend!.querySelectorAll("li")).map((li) => li.textContent)).toEqual([
    "找不到 這段引文在本次試跑的可回驗來源裡找不到，因此不作為證據。",
  ]);
});

function occurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

test("§4.7 每個表狀態徽章都帶一個 aria-hidden 圖示，且圖示旁邊仍有詞", async () => {
  stubPlatform({ evaluated: true });
  await render("succeeded");

  const stateBadges = Array.from(container.querySelectorAll(".badge")).filter((b) =>
    /-(failed|danger|unverifiable|undetermined|unverified|passed)\b/.test(b.className),
  );
  expect(stateBadges.length).toBeGreaterThan(0);
  for (const badge of stateBadges) {
    expect(badge.querySelectorAll('svg[aria-hidden="true"]')).toHaveLength(1);
    expect((badge.textContent ?? "").trim().length).toBeGreaterThan(0);
  }

  const verdictContainer = document.createElement("div");
  document.body.appendChild(verdictContainer);
  const verdictRoot = createRoot(verdictContainer);
  await act(async () => {
    verdictRoot.render(<RunVerdict verdict={{ value: "met", label: "符合", note: "" }} />);
  });
  const verdictBadge = verdictContainer.querySelector(".badge")!;
  expect(verdictBadge.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
  await act(async () => verdictRoot.unmount());
  verdictContainer.remove();
});

test("§2.13 判定來源在清單上方講一次，只有來源不同的那一條在列上覆寫", async () => {
  stubPlatform({ evaluated: true });
  await render("succeeded");
  const text = container.textContent ?? "";

  expect(occurrences(text, "模型評估（不是確定事實）")).toBe(1);
  const uncertain = Array.from(container.querySelectorAll("li.criterion")).find((li) =>
    (li.textContent ?? "").includes("沒有刪掉原始列"),
  );
  expect(uncertain?.textContent).toContain("規則判定");
  const passed = Array.from(container.querySelectorAll("li.criterion")).find((li) =>
    (li.textContent ?? "").includes("輸出是 UTF-8"),
  );
  expect(passed?.textContent).not.toContain("判定來源");

  await waitFor(() => text.length > 0 && (container.textContent ?? "").includes("預期影響"));
  expect(occurrences(container.textContent ?? "", "模型的預測，不是量測結果")).toBe(1);
});

test("EVAL-002 the apply action is offered on a run reached without a skill in its URL", async () => {
  stubPlatform({ evaluated: true });
  await render("succeeded");
  await waitFor(() => (container.textContent ?? "").includes("建立新版本"));

  const apply = Array.from(container.querySelectorAll("button")).find((b) =>
    (b.textContent ?? "").includes("建立新版本"),
  );
  expect(apply).toBeDefined();
  expect(container.textContent).not.toContain("?skill=");
});

test("EVAL-011 the rerun link keeps object context in the path and the new version in search", async () => {
  stubPlatform({ evaluated: true, accepted: true });
  await applyAccepted();

  const href = rerunLink()?.getAttribute("href") ?? "";
  const params = new URLSearchParams(href.slice(href.indexOf("?")));
  expect(href.split("?")[0]).toBe(`/skills/${SKILL}/test-cases/${TEST_CASE}/runs/new`);
  expect(params.get("version")).toBe(NEW_VERSION);
  expect(params.get("against")).toBe(RUN);
  const versionLink = container.querySelector(`a[href="/skills/${SKILL}/versions/${NEW_VERSION}"]`);
  expect(versionLink).not.toBeNull();
  expect(versionLink?.textContent).toContain("開啟剛建立的版本");

  const text = container.textContent ?? "";
  expect(text).toContain("以新版本重跑這個測試題");
  expect(text).toContain("執行前權限確認畫面");
});

test("EVAL-011 a run whose test case no longer resolves says so instead of inventing an id", async () => {
  stubPlatform({ evaluated: true, accepted: true, testCase: false });
  await applyAccepted();

  expect(rerunLink()).toBeUndefined();
  expect(container.textContent).toContain("無法從這裡以相同輸入重跑新版本");
  expect(container.textContent).toContain("已建立新版本");
});

test("an applied suggestion is marked from the apply answer before the evaluation records it", async () => {
  stubPlatform({ evaluated: true, accepted: true });
  await applyAccepted();

  const reject = Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent === "拒絕",
  );
  expect(reject?.disabled).toBe(true);
  expect(container.textContent).toContain("（已套用於新版本）");
});

test("the build button with nothing accepted says what to do instead of sitting disabled", async () => {
  stubPlatform({ evaluated: true });
  await render("succeeded");
  await waitFor(() => (container.textContent ?? "").includes("以已接受的 0 項建議建立新版本"));

  const build = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent === "以已接受的 0 項建議建立新版本",
  );
  expect(build?.disabled).toBe(true);
  const reason = document.getElementById(build?.getAttribute("aria-describedby") ?? "");
  expect(reason?.textContent).toContain("先在上面的建議接受至少一項");
});

test("the none-accepted note is gone once a suggestion is accepted", async () => {
  stubPlatform({ evaluated: true, accepted: true });
  await render("succeeded");
  await waitFor(() => (container.textContent ?? "").includes("以已接受的 1 項建議建立新版本"));

  expect(container.textContent).not.toContain("還沒有接受任何建議");
});

test("a suggestion decision names the pending action before the server answers", async () => {
  stubPlatform({ evaluated: true });
  const settledFetch = globalThis.fetch;
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    if (String(input).includes("/suggestions/s1/decision")) {
      return new Promise<Response>(() => undefined);
    }
    return settledFetch(input, init);
  });
  await render("succeeded");
  await waitFor(() => (container.textContent ?? "").includes("接受"));

  const accept = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent === "接受",
  );
  await act(async () => accept?.click());
  await waitFor(() => accept?.textContent === "接受中…");

  expect(accept?.textContent).toBe("接受中…");
  expect(accept?.disabled).toBe(true);
  expect(container.querySelector('[role="status"]')?.textContent).toContain("正在接受");
});

for (const [status, server, said] of [
  [
    409,
    "this suggestion has already been built into a skill version, so its acceptance cannot be withdrawn; create a further version to change the package again",
    "這個決定被拒絕。這個建議的狀態已經變了，可能已在別處做了決定或建成新版本；請重新讀取目前判定後再試。",
  ],
  [404, "suggestion not found", "這個決定被拒絕。這個建議已經不在了，請重新讀取這份評估。"],
] as const) {
  test(`a suggestion decision refused with ${status} is told in the interface language, not the server's`, async () => {
    stubPlatform({ evaluated: true });
    const settledFetch = globalThis.fetch;
    vi.stubGlobal("fetch", (input: string, init?: RequestInit) =>
      String(input).includes("/suggestions/s1/decision")
        ? Promise.resolve(
            new Response(JSON.stringify({ error: server }), {
              status,
              headers: { "Content-Type": "application/json" },
            }),
          )
        : settledFetch(input, init),
    );
    await render("succeeded");
    await waitFor(() => (container.textContent ?? "").includes("接受"));

    const accept = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "接受",
    );
    await act(async () => accept?.click());
    await waitFor(() => (container.textContent ?? "").includes("這個決定被拒絕"));

    const alert = Array.from(container.querySelectorAll('[role="alert"]')).find((node) =>
      node.textContent?.includes("這個決定被拒絕"),
    );
    expect(alert?.textContent).toBe(said);
    expect(container.textContent).not.toContain(server);
  });
}

test("丙-10 a verdict downgraded for unverifiable evidence is not shown as a judge who does not know", async () => {
  stubPlatform({ evaluated: true });
  await render("succeeded");

  const items = Array.from(container.querySelectorAll("li.criterion"));
  const downgraded = items.find((li) => (li.textContent ?? "").includes("報告有貼出正文"));
  const uncertain = items.find((li) => (li.textContent ?? "").includes("沒有刪掉原始列"));

  expect(downgraded?.querySelector(".badge")?.textContent).toBe("證據無法回驗");
  expect(downgraded?.textContent).toContain("平台降級");
  expect(downgraded?.textContent).toContain("這不是「模型自己說不知道」");

  expect(downgraded?.className).toContain("criterion-unverifiable");
  expect(uncertain?.className).not.toContain("criterion-unverifiable");

  expect(uncertain?.querySelector(".badge")?.textContent).toBe("無法判斷");
  expect(uncertain?.textContent).not.toContain("平台降級");
});

test("EVAL-002 a suggestion that cannot be applied names the rule that blocked it", async () => {
  stubPlatform({ evaluated: true });
  await render("succeeded");
  await waitFor(() => (container.textContent ?? "").includes("查看差異"));

  const button = Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent === "查看差異",
  );
  expect(button).toBeDefined();
  expect(button?.getAttribute("aria-expanded")).toBe("false");
  await act(async () => button?.click());
  await waitFor(() => (container.textContent ?? "").includes("目前無法套用"));

  expect(button?.getAttribute("aria-expanded")).toBe("true");
  expect(container.textContent).toContain("目標檔案已經和建議產生當時不同");
  await act(async () => button?.click());
  expect(button?.getAttribute("aria-expanded")).toBe("false");
  expect(container.querySelector('[aria-label="建議差異"]')).toBeNull();
  await act(async () => button?.click());
  await waitFor(() => (container.textContent ?? "").includes("目前無法套用"));
  expect(button?.getAttribute("aria-expanded")).toBe("true");
});

test("EVAL-001 an old run with no evaluation stops being asked about, and says so", async () => {
  vi.useFakeTimers();
  let calls = 0;
  vi.stubGlobal("fetch", (input: string) => {
    const url = String(input);
    if (url.includes("/evaluation/revisions")) return json({ revisions: [] });
    if (url.includes("/evaluation")) calls++;
    return json({ error: "not found" }, 404);
  });

  await act(async () => {
    root = createRoot(container);
    root.render(
      <QueryClientProvider client={queryClient}>
        <EvaluationPanel runId={RUN} runStatus="succeeded" />
      </QueryClientProvider>,
    );
    await vi.advanceTimersByTimeAsync(0);
  });
  await act(async () => vi.advanceTimersByTimeAsync(0));
  expect(calls).toBe(1);
  expect(container.textContent).toContain("結果會自己出現在這裡");

  await act(async () => vi.advanceTimersByTimeAsync(3000 * 18));
  expect(calls).toBe(19);
  expect(container.textContent).toContain("結果會自己出現在這裡");

  await act(async () => vi.advanceTimersByTimeAsync(3000));
  expect(calls).toBe(20);

  await act(async () => vi.advanceTimersByTimeAsync(3000 * 100));
  expect(calls).toBe(20);

  expect(container.textContent).toContain("未評估");
  expect(container.textContent).toContain("已停止自動確認評估結果");
  expect(container.textContent).toContain(
    "結束不到 24 小時的試跑若沒有評估，平台會在結束後 60 分鐘內自動補上。",
  );
  expect(container.textContent).not.toContain("結果會自己出現在這裡");
});

test("EVAL-001 a judge that never finishes stops being polled, and the promise stops with it", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-15T00:00:00.000Z"));
  let calls = 0;
  vi.stubGlobal("fetch", (input: string) => {
    const url = String(input);
    if (url.includes("/evaluation/revisions")) return json({ revisions: [] });
    if (url.includes("/evaluation")) {
      calls++;
      return json({ ...evaluation, status: "pending", overall: "undetermined" });
    }
    return json({ error: "not found" }, 404);
  });

  await act(async () => {
    root = createRoot(container);
    root.render(
      <QueryClientProvider client={queryClient}>
        <EvaluationPanel runId={RUN} runStatus="succeeded" />
      </QueryClientProvider>,
    );
    await vi.advanceTimersByTimeAsync(0);
  });
  await act(async () => vi.advanceTimersByTimeAsync(0));
  expect(calls).toBe(1);
  expect(container.textContent).toContain("每 3 秒自己查一次");
  expect(container.querySelector(".notice time")?.getAttribute("datetime")).toBe(
    "2026-10-15T00:00:00.000Z",
  );

  await act(async () => vi.advanceTimersByTimeAsync(3000 * 98));
  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(calls).toBe(99);
  expect(container.textContent).toContain("每 3 秒自己查一次");
  expect(container.querySelector(".notice time")?.getAttribute("datetime")).toBe(
    "2026-10-15T00:04:54.000Z",
  );

  await act(async () => vi.advanceTimersByTimeAsync(3000));
  expect(calls).toBe(100);

  await act(async () => vi.advanceTimersByTimeAsync(3000 * 200));
  expect(calls).toBe(100);

  expect(container.textContent).toContain("尚未確認完成判定");
  expect(container.textContent).toContain("已停止自動確認評估結果");
  expect(container.textContent).toContain(
    "停住超過 10 分鐘的評估，平台會自動重新開始，最晚 15 分鐘後再按「重新確認評估結果」就會看到。",
  );
  expect(container.querySelector(".notice time")?.getAttribute("datetime")).toBe(
    "2026-10-15T00:04:57.000Z",
  );
  expect(container.textContent).not.toContain("每 3 秒自己查一次");
  expect(container.textContent).not.toContain("會自己完成");
});

test("EVAL-002 a re-evaluation landing while the page is open brings the revision switcher with it", async () => {
  vi.useFakeTimers();
  let evaluations = 0;
  let revisionReads = 0;
  const second = { ...evaluation, evaluation_id: "eval-2", summary: "重評之後的判定。" };
  vi.stubGlobal("fetch", (input: string) => {
    const url = String(input);
    if (url.includes("/evaluation/revisions")) {
      revisionReads++;
      return json({
        revisions:
          evaluations >= 2
            ? [revisionOf(second, null), revisionOf(evaluation, "2026-08-25T00:00:00Z")]
            : [revisionOf(evaluation, null)],
      });
    }
    if (url.includes("/evaluation")) {
      evaluations++;
      return json(
        evaluations === 1 ? { ...evaluation, status: "pending", overall: "undetermined" } : second,
      );
    }
    return json({ error: "not found" }, 404);
  });

  await act(async () => {
    root = createRoot(container);
    root.render(
      <QueryClientProvider client={queryClient}>
        <EvaluationPanel runId={RUN} runStatus="succeeded" />
      </QueryClientProvider>,
    );
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(container.querySelector("#evaluation-revision")).toBeNull();
  const readsBefore = revisionReads;

  for (let i = 0; i < 4 && !container.textContent?.includes("重評之後的判定。"); i++) {
    await act(async () => vi.advanceTimersByTimeAsync(3000));
  }
  await act(async () => vi.advanceTimersByTimeAsync(0));

  expect(container.textContent).toContain("重評之後的判定。");
  expect(revisionReads).toBeGreaterThan(readsBefore);
  const picker = container.querySelector<HTMLSelectElement>("#evaluation-revision");
  expect(picker).not.toBeNull();
  expect(picker!.querySelectorAll("option")).toHaveLength(3);
  expect(container.textContent).toContain("已被取代");
});

test("evaluation reports a revision history read failure instead of silently hiding it", async () => {
  vi.stubGlobal("fetch", (input: string) => {
    const url = String(input);
    if (url.includes("/evaluation/revisions")) {
      return json({ error: "service unavailable" }, 503);
    }
    if (url.includes("/evaluation")) return json(evaluation);
    return json({ error: "not found" }, 404);
  });

  await act(async () => {
    root = createRoot(container);
    root.render(
      <QueryClientProvider client={queryClient}>
        <EvaluationPanel runId={RUN} runStatus="succeeded" />
      </QueryClientProvider>,
    );
  });

  await waitFor(() => (container.textContent ?? "").includes("暫時無法讀取歷史評估版本"));

  expect(container.textContent).toContain(evaluation.summary);
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("歷史評估版本");
  expect(container.querySelector("#evaluation-revision")).toBeNull();
});

test("an evaluation address that no longer reads still offers the history to switch back", async () => {
  const current = { ...evaluation, evaluation_id: "eval-2", summary: "重評之後的判定。" };
  vi.stubGlobal("fetch", (input: string) => {
    const url = String(input);
    if (url.includes("/evaluation/revisions")) {
      return json({
        revisions: [revisionOf(current, null), revisionOf(evaluation, "2026-08-25T00:00:00Z")],
      });
    }
    if (url.includes("revision=eval-gone")) return json({ error: "not found" }, 404);
    if (url.includes("/evaluation")) return json(current);
    return json({ error: "not found" }, 404);
  });

  setSearch({ evaluation: "eval-gone" });
  await render("succeeded");

  await waitFor(() => container.querySelector("#evaluation-revision") !== null);
  expect(container.querySelector("#evaluation-revision")?.querySelectorAll("option")).toHaveLength(
    3,
  );
});

test("a pending evaluation that completes refreshes the verdict its history lists", async () => {
  vi.useFakeTimers();
  let evaluations = 0;
  const older = { ...evaluation, evaluation_id: "eval-0" };
  const pending = {
    ...evaluation,
    evaluation_id: "eval-1",
    status: "pending",
    overall: "undetermined",
    evaluated_at: null,
  } as const;
  const completed = { ...evaluation, evaluation_id: "eval-1", overall: "met" } as const;
  vi.stubGlobal("fetch", (input: string) => {
    const url = String(input);
    if (url.includes("/evaluation/revisions")) {
      return json({
        revisions: [
          revisionOf(evaluations >= 2 ? completed : pending, null),
          revisionOf(older, "2026-08-25T00:00:00Z"),
        ],
      });
    }
    if (url.includes("/evaluation")) {
      evaluations++;
      return json(evaluations === 1 ? pending : completed);
    }
    return json({ error: "not found" }, 404);
  });

  await act(async () => {
    root = createRoot(container);
    root.render(
      <QueryClientProvider client={queryClient}>
        <EvaluationPanel runId={RUN} runStatus="succeeded" />
      </QueryClientProvider>,
    );
    await vi.advanceTimersByTimeAsync(0);
  });
  const picker = () => container.querySelector("#evaluation-revision")?.textContent ?? "";
  for (let i = 0; i < 5 && picker() === ""; i++) {
    await act(async () => vi.advanceTimersByTimeAsync(10));
  }
  expect(picker()).toContain("評估中｜無法判斷");
  expect(picker()).not.toContain("無法解讀的時間格式");

  await act(async () => vi.advanceTimersByTimeAsync(3000));
  await act(async () => vi.advanceTimersByTimeAsync(0));

  expect(picker()).toContain("符合");
  expect(picker()).not.toContain("無法判斷");
});

function revisionOf(source: Evaluation, supersededAt: string | null) {
  return {
    evaluation_id: source.evaluation_id,
    judge_prompt_version: source.judge_prompt_version,
    rubric_version: source.rubric_version,
    overall: source.overall,
    evaluated_at: source.evaluated_at,
    superseded_at: supersededAt,
  };
}

test("switching cached evaluation revisions does not reuse another revision's feedback draft", async () => {
  stubPlatform({ evaluated: true });
  const second: Evaluation = {
    ...evaluation,
    evaluation_id: "eval-new",
    summary: "second revision summary",
    feedback: {
      helpful: true,
      comment: "second saved comment",
      submitted_at: "2026-10-13T12:00:00Z",
    },
  };
  const originalFetch = globalThis.fetch;
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) =>
    String(input).includes("revision=eval-new") ? json(second) : originalFetch(input, init),
  );
  queryClient.setQueryData(["evaluation", RUN, "eval-new"], second);
  await render("succeeded");
  const comment = () => container.querySelector<HTMLTextAreaElement>("#feedback-comment")!;
  await waitFor(() => comment() !== null);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
      comment(),
      "unsent first draft",
    );
    comment().dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(comment().value).toBe("unsent first draft");
  await act(async () => {
    setSearch({ evaluation: "eval-new" });
    root.render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <EvaluationPanel runId={RUN} runStatus="succeeded" />
        </QueryClientProvider>
      </StrictMode>,
    );
  });
  await waitFor(() => container.textContent!.includes("second revision summary"));
  expect(comment().value).toBe("second saved comment");
});

test("R4: the evaluation revision comes from the address, and the switcher writes it back", async () => {
  const superseded = { ...evaluation, evaluation_id: "eval-1", summary: "被取代的那一份判定。" };
  const current = { ...evaluation, evaluation_id: "eval-2", summary: "重評之後的判定。" };
  const asked: string[] = [];
  vi.stubGlobal("fetch", (input: string) => {
    const url = String(input);
    asked.push(url);
    if (url.includes("/evaluation/revisions")) {
      return json({
        revisions: [revisionOf(current, null), revisionOf(superseded, "2026-08-25T00:00:00Z")],
      });
    }
    if (url.includes("/evaluation")) {
      return json(url.includes(`revision=${superseded.evaluation_id}`) ? superseded : current);
    }
    return json({ error: "not found" }, 404);
  });

  setSearch({ evaluation: superseded.evaluation_id });
  await render("succeeded");

  expect(asked.some((url) => url.includes(`revision=${superseded.evaluation_id}`))).toBe(true);
  expect(container.textContent).toContain("被取代的那一份判定。");
  await waitFor(() => container.querySelector("#evaluation-revision") !== null);
  const picker = container.querySelector<HTMLSelectElement>("#evaluation-revision")!;
  expect(picker.value).toBe(superseded.evaluation_id);

  const setValue = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!;
  await act(async () => {
    setValue.call(picker, "");
    picker.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(navigations).toHaveLength(1);
  expect(navigations[0].evaluation).toBeUndefined();
});

function runRead() {
  return json({
    ...RUNS.runs[0],
    run_id: RUN,
    skill_id: SKILL,
    skill_version_id: "22222222-2222-2222-2222-222222222222",
    test_case_snapshot_id: "33333333-3333-3333-3333-333333333333",
    test_case_id: TEST_CASE,
  });
}

test("04 丙-147 an unreported cost shows 未測量 and never claims 模型閘道實付", async () => {
  vi.stubGlobal("fetch", (input: string) => {
    const url = String(input);
    if (url.endsWith("/runs/" + RUN)) return runRead();
    if (url.includes("/evaluation/revisions")) return json({ revisions: [] });
    if (url.includes("/evaluation")) {
      return json({
        ...evaluation,
        cost: {
          evaluation_credits: null,
          source: "unreported",
          note: "Judge 這一次呼叫沒有回報花費：這裡是未測量，不是 0 美元。",
        },
      });
    }
    if (url.includes("/suggestions")) return json({ evaluation_id: "eval-1", suggestions: [] });
    return json({ error: "not found" }, 404);
  });

  await render("succeeded");
  const text = container.textContent ?? "";
  expect(text).toContain("未測量");
  expect(text).not.toContain("模型閘道實付");
});

test.each([
  ["restricted", "這個小工具的來源授權還在審查中，審查期間不產生改善建議。"],
  ["not_needed", "這次判定為符合，也沒有需要處理的發現，所以沒有改善建議。"],
  ["no_evidence", "這份評估沒有可以引用的證據；平台不提出沒有根據的建議，所以沒有改善建議。"],
  [
    "unavailable",
    "這次產生改善建議時模型沒有回應，所以沒有建議；這不代表小工具沒有可以改進的地方。下一次試跑的評估會再產生一次。",
  ],
  ["none_proposed", "模型看過這份評估，沒有提出改善建議。"],
  ["none_kept", "模型提出的建議都沒有通過證據核對，平台一條都沒有保留。"],
  [undefined, "這份評估沒有產生改善建議。"],
])(
  "EVAL-002 an empty suggestion list with outcome %s says why it is empty",
  async (outcome, sentence) => {
    vi.stubGlobal("fetch", (input: string) => {
      const url = String(input);
      if (url.endsWith("/runs/" + RUN)) return runRead();
      if (url.includes("/evaluation/revisions")) return json({ revisions: [] });
      if (url.includes("/evaluation")) return json(evaluation);
      if (url.includes("/suggestions"))
        return json({ evaluation_id: "eval-1", outcome, suggestions: [] });
      return json({ error: "not found" }, 404);
    });

    await render("succeeded");
    await waitFor(() => (container.textContent ?? "").includes(sentence));
  },
);

test("04 丙-148③ a run with no judge folds the two blank lines into one sentence", async () => {
  vi.stubGlobal("fetch", (input: string) => {
    const url = String(input);
    if (url.endsWith("/runs/" + RUN)) return runRead();
    if (url.includes("/evaluation/revisions")) return json({ revisions: [] });
    if (url.includes("/evaluation"))
      return json({ ...evaluation, judge_model: "", judge_prompt_version: "" });
    if (url.includes("/suggestions")) return json({ evaluation_id: "eval-1", suggestions: [] });
    return json({ error: "not found" }, 404);
  });

  await render("succeeded");
  const text = container.textContent ?? "";
  expect(text).toContain("這次沒有跑");
  expect(text).not.toContain("未使用模型");
  expect(text).not.toContain("Judge prompt 版本：");
});

test("04 丙-143(c) a feedback 401 reads as 需要登入, never the raw server message", async () => {
  stubPlatform({ evaluated: true });
  await render("succeeded");
  await waitFor(() => (container.textContent ?? "").includes("有幫助"));

  vi.stubGlobal("fetch", (input: string) => {
    const url = String(input);
    if (url.includes("/evaluation/feedback")) return json({ error: "not authenticated" }, 401);
    if (url.endsWith("/runs/" + RUN)) return runRead();
    if (url.includes("/evaluation/revisions")) return json({ revisions: [] });
    if (url.includes("/evaluation")) return json(evaluation);
    if (url.includes("/suggestions")) return json({ evaluation_id: "eval-1", suggestions: [] });
    return json({ error: "not found" }, 404);
  });

  const helpful = Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent === "有幫助",
  );
  await act(async () => helpful?.click());
  await waitFor(() => (container.textContent ?? "").includes("需要登入"));
  expect(container.textContent).not.toContain("not authenticated");
});

test("04 丙-143(c) an apply 422 shows every rejected suggestion's own reason", async () => {
  stubPlatform({ evaluated: true, accepted: true });
  await render("succeeded");
  await waitFor(() => (container.textContent ?? "").includes("建立新版本"));

  vi.stubGlobal("fetch", (input: string) => {
    const url = String(input);
    if (url.includes("/versions/from-suggestions")) {
      return json(
        {
          error: "not one of the suggestions could be applied, so no version was created",
          rejected_suggestions: [
            { suggestion_id: "s1", blocked_reason: "target_changed", message: "s1 目標檔案變了。" },
            { suggestion_id: "s2", blocked_reason: "diff_unavailable", message: "s2 算不出差異。" },
          ],
        },
        422,
      );
    }
    if (url.endsWith("/runs/" + RUN)) return runRead();
    if (url.includes("/evaluation/revisions")) return json({ revisions: [] });
    if (url.includes("/evaluation")) return json(evaluation);
    if (url.includes("/suggestions"))
      return json({
        evaluation_id: "eval-1",
        suggestions: [{ ...suggestion, decision: "accepted" }, suggestion2],
      });
    return json({ error: "not found" }, 404);
  });

  const apply = Array.from(container.querySelectorAll("button")).find((b) =>
    (b.textContent ?? "").includes("建立新版本"),
  );
  await act(async () => apply?.click());
  await waitFor(() => (container.textContent ?? "").includes("沒有一項建議可以套用"));
  expect(container.textContent).toContain("s1 目標檔案變了。");
  expect(container.textContent).toContain("s2 算不出差異。");
});

test("04 丙-143(e) a suggestion already built into a version cannot be rejected from here", async () => {
  vi.stubGlobal("fetch", (input: string) => {
    const url = String(input);
    if (url.endsWith("/runs/" + RUN)) return runRead();
    if (url.includes("/evaluation/revisions")) return json({ revisions: [] });
    if (url.includes("/evaluation")) return json(evaluation);
    if (url.includes("/suggestions"))
      return json({
        evaluation_id: "eval-1",
        suggestions: [
          { ...suggestion, decision: "accepted", applied_skill_version_id: NEW_VERSION },
        ],
      });
    return json({ error: "not found" }, 404);
  });

  await render("succeeded");
  await waitFor(() => (container.textContent ?? "").includes("拒絕"));
  const reject = Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent === "拒絕",
  );
  expect(reject?.disabled).toBe(true);
  expect(container.textContent).toContain("已建成版本的建議不能撤回");
});

test.each([
  { label: "a run without an evaluation", evaluated: false, asks: 0 },
  { label: "an evaluated run", evaluated: true, asks: 1 },
])("$label asks for its evaluation history $asks times", async ({ evaluated, asks }) => {
  stubPlatform({ evaluated });
  const platform = globalThis.fetch;
  let historyAsks = 0;
  vi.stubGlobal("fetch", (input: string) => {
    if (String(input).includes("/evaluation/revisions")) historyAsks += 1;
    return platform(input);
  });
  await render(evaluated ? "succeeded" : "running");
  await waitFor(() => historyAsks >= asks);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 100));
  });
  expect(historyAsks).toBe(asks);
});

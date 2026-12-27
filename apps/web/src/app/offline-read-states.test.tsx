import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { onlineManager, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createMemoryHistory } from "@tanstack/react-router";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { createAppRouter } from "./router";
import { queryClient } from "../core/api/queryClient";
import { queryKeys } from "../core/api/queryKeys";
import { VersionDiff } from "../features/runs/components/VersionDiff";
import {
  ADMIN_AGENT_RUNS,
  ADMIN_AGENT_STEPS,
  ADMIN_AGENT_FINDING as ADMIN_AGENT_FINDING_DETAIL,
  ADMIN_AGENT_PROPOSAL,
  ADMIN_AGENTS,
  ADMIN_AGENT_PROPOSALS,
  ADMIN_COST_STATISTICS,
  ADMIN_DISPATCH,
  ADMIN_EXPOSURE_QUEUE,
  ADMIN_MCP_TOOLS,
  ADMIN_MODEL_BUDGETS,
  ADMIN_ROSTERS,
  ADMIN_RUN_SETTINGS,
  ADMIN_SETTINGS,
  ADMIN_TREND_COST,
  AGENT_FAILED_RUN,
  AGENT_FINDING,
  AGENT_PROPOSAL,
  AGENT_REPORT_RUN,
  ME,
  RUN,
  VERSION,
  RUNS,
  RUN_ARTIFACTS,
  TRACE_GENERAL,
  EVALUATION,
  SUGGESTIONS,
  COMPARISON,
  VERSION_DIFF,
  TEST_CASE,
  TEST_CASE_DRAFT,
  SKILL_VERSIONS,
  PUBLICATION,
  PUBLISHER,
  SKILL,
  DOWNLOADS,
  platformResponse,
} from "../testing/fixtures/platform";
import { DEFAULT_WAIT_MS, pollUntil } from "../testing/poll";
import { preloadEveryPage } from "../testing/pages";

beforeAll(preloadEveryPage);

const offlineReads = [
  {
    page: "skill files",
    route: `/skills/${SKILL}/files`,
    queryKey: queryKeys.skills.files(SKILL),
    request: `/api/skills/${SKILL}/files`,
    wait: "等待連線以讀取套件檔案清單；恢復連線後會繼續讀取。",
    ready: "用法說明。",
  },
  {
    page: "skill detail",
    route: `/skills/${SKILL}`,
    queryKey: queryKeys.skills.detail(SKILL),
    request: `/api/skills/${SKILL}`,
    wait: "等待連線以讀取這個小工具；恢復連線後會繼續讀取。",
    ready: "PDF Summariser",
  },
  {
    page: "packaging",
    route: `/skills/${SKILL}/package`,
    queryKey: queryKeys.skills.embedded(SKILL),
    request: `/api/skills/${SKILL}?view=embedded`,
    wait: "等待連線以讀取這個小工具；恢復連線後會繼續讀取。",
    ready: "小工具套件",
  },
];

const runLabOfflineReads = [
  {
    page: "general run trace",
    route: `/runs/${RUN}`,
    queryKey: queryKeys.trace.page(RUN, "general", 0),
    request: `/runs/${RUN}/trace`,
    wait: "等待連線以讀取執行紀錄；恢復連線後會繼續讀取。",
    ready: "執行狀態：執行失敗（failed）",
    seed: [
      [queryKeys.runs.detail(RUN), RUNS.runs[0]],
      [queryKeys.runs.artifacts(RUN), RUN_ARTIFACTS],
      [queryKeys.evaluation.revision(RUN), EVALUATION],
      [queryKeys.evaluation.revisions(RUN), { revisions: [] }],
    ],
  },
  {
    page: "advanced run trace",
    route: `/runs/${RUN}`,
    action: "進階模式",
    queryKey: queryKeys.trace.page(RUN, "advanced", 0),
    request: `/runs/${RUN}/trace?mode=advanced&after=0`,
    wait: "等待連線以讀取原始事件（一頁最多 1,000 筆，資料量大）；恢復連線後會繼續讀取。",
    ready: "Trace 事件串流統計",
    seed: [
      [queryKeys.runs.detail(RUN), { ...RUNS.runs[0], status: "running" }],
      [queryKeys.trace.page(RUN, "general", 0), { ...TRACE_GENERAL, status: "running" }],
      [queryKeys.runs.artifacts(RUN), RUN_ARTIFACTS],
      [queryKeys.evaluation.revision(RUN), EVALUATION],
      [queryKeys.evaluation.revisions(RUN), { revisions: [] }],
    ],
  },
  {
    page: "run artifacts",
    route: `/runs/${RUN}`,
    queryKey: queryKeys.runs.artifacts(RUN),
    request: `/runs/${RUN}/artifacts`,
    wait: "等待連線以讀取產出清單；恢復連線後會繼續讀取。",
    ready: "summary.md",
    seed: [
      [queryKeys.runs.detail(RUN), RUNS.runs[0]],
      [queryKeys.trace.page(RUN, "general", 0), TRACE_GENERAL],
      [queryKeys.evaluation.revision(RUN), EVALUATION],
      [queryKeys.evaluation.revisions(RUN), { revisions: [] }],
    ],
  },
  {
    page: "run suggestions",
    route: `/runs/${RUN}`,
    queryKey: queryKeys.evaluation.suggestions(RUN),
    request: `/runs/${RUN}/suggestions`,
    wait: "等待連線以讀取改善建議；恢復連線後會繼續讀取。",
    ready: "SKILL.md 沒有交代輸出欄位。",
    seed: [
      [queryKeys.runs.detail(RUN), RUNS.runs[0]],
      [queryKeys.trace.page(RUN, "general", 0), TRACE_GENERAL],
      [queryKeys.runs.artifacts(RUN), RUN_ARTIFACTS],
      [queryKeys.evaluation.revision(RUN), EVALUATION],
      [queryKeys.evaluation.revisions(RUN), { revisions: [] }],
    ],
  },
  {
    page: "suggestion diff",
    route: `/runs/${RUN}`,
    action: "查看差異",
    queryKey: queryKeys.evaluation.suggestionDiff("s1"),
    request: "/suggestions/s1/diff",
    wait: "等待連線以讀取差異；恢復連線後會繼續讀取。",
    ready: "沒有可顯示的差異。",
    seed: [
      [queryKeys.runs.detail(RUN), RUNS.runs[0]],
      [queryKeys.trace.page(RUN, "general", 0), TRACE_GENERAL],
      [queryKeys.runs.artifacts(RUN), RUN_ARTIFACTS],
      [queryKeys.evaluation.revision(RUN), EVALUATION],
      [queryKeys.evaluation.revisions(RUN), { revisions: [] }],
      [queryKeys.evaluation.suggestions(RUN), SUGGESTIONS],
    ],
  },
  {
    page: "test case detail",
    route: `/lab/test-cases/${TEST_CASE}`,
    queryKey: queryKeys.testCases.detail(TEST_CASE),
    request: `/test-cases/${TEST_CASE}`,
    wait: "等待連線以讀取測試題；恢復連線後會繼續讀取。",
    ready: TEST_CASE_DRAFT.name,
  },
  {
    page: "dataset upload test case",
    route: `/lab/test-cases/${TEST_CASE}/datasets`,
    queryKey: queryKeys.testCases.detail(TEST_CASE),
    request: `/test-cases/${TEST_CASE}`,
    wait: "等待連線以讀取測試題；恢復連線後會繼續讀取。",
    ready: TEST_CASE_DRAFT.name,
  },
  {
    page: "dataset upload rules",
    route: `/lab/test-cases/${TEST_CASE}/datasets`,
    queryKey: queryKeys.lab.datasetLimits,
    request: "/test-cases/limits",
    wait: "等待連線以讀取上傳規則；恢復連線後會繼續讀取。",
    ready: "單一檔案最大 25 MB",
    seed: [[queryKeys.testCases.detail(TEST_CASE), TEST_CASE_DRAFT]],
  },
  {
    page: "preflight test case",
    route: `/skills/${SKILL}/test-cases/${TEST_CASE}/runs/new?version=${VERSION}`,
    queryKey: queryKeys.testCases.detail(TEST_CASE),
    request: `/test-cases/${TEST_CASE}`,
    wait: "等待連線以讀取測試題脈絡；恢復連線後會繼續讀取。",
    ready: "測試題",
    seed: [[queryKeys.skills.versions(SKILL), SKILL_VERSIONS]],
  },
  {
    page: "preflight versions",
    route: `/skills/${SKILL}/test-cases/${TEST_CASE}/runs/new?version=${VERSION}`,
    queryKey: queryKeys.skills.versions(SKILL),
    request: `/skills/${SKILL}/versions`,
    wait: "等待連線以確認這個版本；恢復連線後會繼續讀取。",
    ready: "v1",
    seed: [[queryKeys.testCases.detail(TEST_CASE), TEST_CASE_DRAFT]],
  },
  {
    page: "preflight authorization summary",
    route: `/skills/${SKILL}/test-cases/${TEST_CASE}/runs/new?version=${VERSION}`,
    queryKey: queryKeys.lab.preflight(SKILL, VERSION, TEST_CASE),
    request: `/skills/${SKILL}/runs/preflight?version_id=${VERSION}&test_case_id=${TEST_CASE}`,
    wait: "等待連線以讀取權限摘要；恢復連線後會繼續讀取。",
    ready: "預估點數（估計值）",
    seed: [
      [queryKeys.testCases.detail(TEST_CASE), TEST_CASE_DRAFT],
      [queryKeys.skills.detail(SKILL), platformResponse(`/api/skills/${SKILL}`).body],
      [queryKeys.skills.versions(SKILL), SKILL_VERSIONS],
    ],
  },
];

const operatorMe = { ...ME, operator: true };
const adminOfflineReads = [
  {
    page: "admin overview",
    route: "/admin",
    checks: [
      { key: queryKeys.admin.dispatch, request: "/admin/dispatch", ready: "停止派送" },
      {
        key: queryKeys.admin.agentProposalPage("proposed", 0),
        request: "/admin/agents/proposals?view=proposed&offset=0",
        ready: "1 件待核准",
      },
      { key: queryKeys.admin.exposureQueue, request: "/admin/exposure-reviews", ready: "1 件待審" },
      {
        key: queryKeys.admin.agentFindingList("live"),
        request: "/admin/agents/findings",
        ready: "2 件待辦",
      },
    ],
    wait: "等待連線以確認後台狀態；恢復連線後會繼續讀取。",
    ready: "目前有 4 類狀態需留意。",
    tileWait: true,
  },
  {
    page: "cost statistics",
    route: "/admin/cost-statistics",
    checks: [
      {
        key: queryKeys.admin.costStatistics,
        request: "/admin/cost-statistics",
        wait: "等待連線以讀取成本統計；恢復連線後會繼續讀取。",
        ready: "$0.0041",
      },
    ],
  },
  {
    page: "rosters",
    route: "/admin/rosters",
    checks: [
      {
        key: queryKeys.admin.rosters,
        request: "/admin/rosters",
        wait: "等待連線以讀取名冊；恢復連線後會繼續讀取。",
        ready: "11111111-1111-1111-1111-111111111111",
      },
    ],
  },
  {
    page: "model call timeouts",
    route: "/admin/model-budgets",
    checks: [
      {
        key: queryKeys.admin.modelBudgets,
        request: "/admin/model-budgets",
        wait: "等待連線以讀取模型呼叫逾時；恢復連線後會繼續讀取。",
        ready: "目前：90 秒（已調整）",
      },
    ],
  },
  {
    page: "settings",
    route: "/admin/settings",
    checks: [
      {
        key: queryKeys.admin.settings,
        request: "/admin/settings",
        wait: "等待連線以讀取平台設定；恢復連線後會繼續讀取。",
        ready: "評估判定的評審團關閉：一個判定（預設）",
      },
      {
        key: queryKeys.admin.runSettings,
        request: "/admin/settings/runs",
        wait: "等待連線以讀取試跑設定；恢復連線後會繼續讀取。",
        ready: "目前：3 輪（可設 1–10 輪）",
      },
      {
        key: queryKeys.admin.mcpTools,
        request: "/admin/mcp-tools",
        wait: "等待連線以讀取MCP 工具清單；恢復連線後會繼續讀取。",
        ready: "mcp__calendar__create_event",
      },
    ],
  },
  {
    page: "dispatch",
    route: "/admin/dispatch",
    checks: [
      {
        key: queryKeys.admin.dispatch,
        request: "/admin/dispatch",
        wait: "等待連線以讀取派送狀態；恢復連線後會繼續讀取。",
        ready: "sandbox escape suspected on node-2",
      },
    ],
  },
  {
    page: "trends",
    route: "/admin/trends",
    checks: [
      {
        key: queryKeys.admin.trend("cost", 30),
        request: "/admin/trends/cost?days=30",
        wait: "等待連線以讀取每日成本（美元，含估計值）；恢復連線後會繼續讀取。",
        ready: "2026-08-14 到 2026-09-12",
      },
      {
        key: queryKeys.admin.trend("credits", 30),
        request: "/admin/trends/credits?days=30",
        wait: "等待連線以讀取每日點數異動（淨額）；恢復連線後會繼續讀取。",
        ready: "全平台目前餘額總和：1268 點。",
      },
      {
        key: queryKeys.admin.trend("runs", 30),
        request: "/admin/trends/runs?days=30",
        wait: "等待連線以讀取每天建立的試跑紀錄（依目前狀態）；恢復連線後會繼續讀取。",
        ready: "2026-08-14 到 2026-09-12",
      },
      {
        key: queryKeys.admin.trend("operator-actions", 30),
        request: "/admin/trends/operator-actions?days=30",
        wait: "等待連線以讀取每日 operator 動作；恢復連線後會繼續讀取。",
        ready: "2026-08-14 到 2026-09-12",
      },
      {
        key: queryKeys.admin.trend("funnel", 30),
        request: "/admin/trends/funnel?days=30",
        wait: "等待連線以讀取漏斗各段每天到達的數量；恢復連線後會繼續讀取。",
        ready: "搜尋過的工作階段",
      },
      {
        key: queryKeys.admin.trend("journeys", 30),
        request: "/admin/trends/journeys?days=30",
        wait: "等待連線以讀取從搜尋到下載；恢復連線後會繼續讀取。",
        ready: "搜尋過的 20 個工作階段中",
      },
    ],
  },
  {
    page: "agent workbench",
    route: "/admin/agents",
    checks: [
      {
        key: queryKeys.admin.agents,
        request: "/admin/agents",
        wait: "等待連線以讀取Agent 控制；恢復連線後會繼續讀取。",
        ready: "daily-report",
      },
      {
        key: queryKeys.admin.agentRuns,
        request: "/admin/agents/runs",
        wait: "等待連線以讀取執行紀錄；恢復連線後會繼續讀取。",
        ready: "分割表輪替從來沒有成功過，已經超過兩個週期。",
      },
      {
        key: queryKeys.admin.agentProposalPage("proposed", 0),
        request: "/admin/agents/proposals?view=proposed&offset=0",
        wait: "等待連線以讀取提案；恢復連線後會繼續讀取。",
        ready: "建議現在補跑一次。",
      },
    ],
  },
  {
    page: "finding detail",
    route: `/admin/agents?finding=${AGENT_FINDING}`,
    checks: [
      {
        key: queryKeys.admin.agentFinding(AGENT_FINDING),
        request: `/admin/agents/findings/${AGENT_FINDING}`,
        wait: "等待連線以讀取這件事；恢復連線後會繼續讀取。",
        ready: "分割表輪替從來沒有成功過，已經超過兩個週期。",
      },
    ],
  },
  {
    page: "proposal detail",
    route: `/admin/agents?proposal=${AGENT_PROPOSAL}`,
    checks: [
      {
        key: queryKeys.admin.agentProposal(AGENT_PROPOSAL),
        request: `/admin/agents/proposals/${AGENT_PROPOSAL}`,
        wait: "等待連線以讀取這個提案；恢復連線後會繼續讀取。",
        ready: "分割表輪替從來沒有成功過，建議現在補跑一次。",
      },
    ],
  },
  {
    page: "run detail",
    route: `/admin/agents?run=${AGENT_FAILED_RUN}`,
    checks: [
      {
        key: queryKeys.admin.agentRun(AGENT_FAILED_RUN),
        request: `/admin/agents/runs/${AGENT_FAILED_RUN}`,
        wait: "等待連線以讀取執行紀錄；恢復連線後會繼續讀取。",
        ready: "CPU 使用率偏高。",
      },
    ],
  },
  {
    page: "run steps",
    route: `/admin/agents?run=${AGENT_REPORT_RUN}`,
    checks: [
      {
        key: queryKeys.admin.agentRun(AGENT_REPORT_RUN),
        request: `/admin/agents/runs/${AGENT_REPORT_RUN}`,
        wait: undefined,
        ready: "分割表輪替從來沒有成功過，已經超過兩個週期。",
      },
      {
        key: queryKeys.admin.agentSteps(AGENT_REPORT_RUN),
        request: `/admin/agents/runs/${AGENT_REPORT_RUN}/steps`,
        wait: "等待連線以讀取執行步驟；恢復連線後會繼續讀取。",
        ready: "maintenance_report",
      },
    ],
    seedRun: true,
  },
  {
    page: "exposure queue",
    route: "/admin/exposure",
    checks: [
      {
        key: queryKeys.admin.exposureQueue,
        request: "/admin/exposure-reviews",
        wait: "等待連線以讀取待審清單；恢復連線後會繼續讀取。",
        ready: `${PUBLISHER}/${PUBLICATION}`,
      },
    ],
  },
  {
    page: "selected exposure case",
    route: `/admin/exposure?publication=${PUBLISHER}/${PUBLICATION}`,
    checks: [
      {
        key: queryKeys.admin.exposureCase(`${PUBLISHER}/${PUBLICATION}`),
        request: `/admin/publications/${PUBLISHER}/${PUBLICATION}/exposure`,
        wait: "等待連線以讀取這一筆的曝光審核資料；恢復連線後會繼續讀取。",
        ready: "把 PDF 整理成重點摘要，附上引用頁碼。",
      },
    ],
  },
  {
    page: "governance search",
    route: `/admin/skills?q=${SKILL}`,
    checks: [
      {
        key: queryKeys.admin.skillSearch(SKILL),
        request: `/admin/skills?q=${SKILL}`,
        wait: "等待連線以讀取小工具治理狀態；恢復連線後會繼續讀取。",
        ready: "PDF Summariser",
      },
    ],
  },
];

type AdminErrorRetryCase = {
  page: string;
  route: string;
  key: readonly unknown[];
  request: string;
  what: string;
  wait: string;
  ready: string;
  recovered: string;
  control: "shared" | "dispatch" | "trends" | "agents" | "none";
  retryLabel?: string;
  session?: boolean;
};

const adminErrorRetries: AdminErrorRetryCase[] = [
  {
    page: "operator session",
    route: "/admin/rosters",
    key: queryKeys.me,
    request: "/me",
    what: "後台",
    wait: "等待連線以重新讀取後台；恢復連線後會繼續讀取。",
    ready: "名冊",
    recovered: "recovered-admin",
    control: "shared",
    session: true,
  },
  {
    page: "cost statistics",
    route: "/admin/cost-statistics",
    key: queryKeys.admin.costStatistics,
    request: "/admin/cost-statistics",
    what: "成本統計",
    wait: "等待連線以重新讀取成本統計；恢復連線後會繼續讀取。",
    ready: "$0.0041",
    recovered: "99",
    control: "shared",
  },
  {
    page: "cost trend",
    route: "/admin/trends",
    key: queryKeys.admin.trend("cost", 30),
    request: "/admin/trends/cost?days=30",
    what: "每日成本（美元，含估計值）",
    wait: "等待連線以重新讀取每日成本（美元，含估計值）；恢復連線後會繼續讀取。",
    ready: "2026-08-14 到 2026-09-12",
    recovered: "$9.00",
    control: "trends",
  },
  {
    page: "dispatch status",
    route: "/admin/dispatch",
    key: queryKeys.admin.dispatch,
    request: "/admin/dispatch",
    what: "派送狀態",
    wait: "等待連線以重新讀取派送狀態；恢復連線後會繼續讀取。",
    ready: "sandbox escape suspected on node-2",
    recovered: "recovered-dispatch-note",
    control: "dispatch",
  },
  {
    page: "platform settings",
    route: "/admin/settings",
    key: queryKeys.admin.settings,
    request: "/admin/settings",
    what: "平台設定",
    wait: "等待連線以重新讀取平台設定；恢復連線後會繼續讀取。",
    ready: "評估判定的評審團關閉：一個判定（預設）",
    recovered: "開啟：三個判定逐條多數決",
    control: "shared",
    retryLabel: "再讀取平台設定",
  },
  {
    page: "run settings",
    route: "/admin/settings",
    key: queryKeys.admin.runSettings,
    request: "/admin/settings/runs",
    what: "試跑設定",
    wait: "等待連線以重新讀取試跑設定；恢復連線後會繼續讀取。",
    ready: "目前：3 輪（可設 1–10 輪）",
    recovered: "目前：4 輪（可設 1–10 輪）",
    control: "shared",
    retryLabel: "再讀取試跑設定",
  },
  {
    page: "MCP tools",
    route: "/admin/settings",
    key: queryKeys.admin.mcpTools,
    request: "/admin/mcp-tools",
    what: "MCP 工具清單",
    wait: "等待連線以重新讀取MCP 工具清單；恢復連線後會繼續讀取。",
    ready: "mcp__calendar__create_event",
    recovered: "mcp__recovered__probe",
    control: "shared",
    retryLabel: "再讀取 MCP 工具清單",
  },
  {
    page: "rosters",
    route: "/admin/rosters",
    key: queryKeys.admin.rosters,
    request: "/admin/rosters",
    what: "名冊",
    wait: "等待連線以重新讀取名冊；恢復連線後會繼續讀取。",
    ready: "11111111-1111-1111-1111-111111111111",
    recovered: "recovered-roster@example.test",
    control: "shared",
  },
  {
    page: "model call timeouts",
    route: "/admin/model-budgets",
    key: queryKeys.admin.modelBudgets,
    request: "/admin/model-budgets",
    what: "模型呼叫逾時",
    wait: "等待連線以重新讀取模型呼叫逾時；恢復連線後會繼續讀取。",
    ready: "目前：90 秒（已調整）",
    recovered: "recovered-budget-reason",
    control: "shared",
  },
  {
    page: "exposure queue",
    route: "/admin/exposure",
    key: queryKeys.admin.exposureQueue,
    request: "/admin/exposure-reviews",
    what: "待審清單",
    wait: "等待連線以重新讀取待審清單；恢復連線後會繼續讀取。",
    ready: `${PUBLISHER}/${PUBLICATION}`,
    recovered: "recovered-exposure-name",
    control: "shared",
  },
  {
    page: "agent controls",
    route: "/admin/agents",
    key: queryKeys.admin.agents,
    request: "/admin/agents",
    what: "Agent 控制",
    wait: "等待連線以重新讀取Agent 控制；恢復連線後會繼續讀取。",
    ready: "daily-report",
    recovered: "recovered-agent-purpose",
    control: "agents",
  },
  {
    page: "agent runs",
    route: "/admin/agents",
    key: queryKeys.admin.agentRuns,
    request: "/admin/agents/runs",
    what: "執行紀錄",
    wait: "等待連線以重新讀取執行紀錄；恢復連線後會繼續讀取。",
    ready: "分割表輪替從來沒有成功過，已經超過兩個週期。",
    recovered: "recovered-agent-run-reason",
    control: "shared",
  },
  {
    page: "agent run steps",
    route: `/admin/agents?run=${AGENT_REPORT_RUN}`,
    key: queryKeys.admin.agentSteps(AGENT_REPORT_RUN),
    request: `/admin/agents/runs/${AGENT_REPORT_RUN}/steps`,
    what: "執行步驟",
    wait: "等待連線以重新讀取執行步驟；恢復連線後會繼續讀取。",
    ready: "maintenance_report",
    recovered: "recovered_step",
    control: "shared",
  },
  {
    page: "finding detail",
    route: `/admin/agents?finding=${AGENT_FINDING}`,
    key: queryKeys.admin.agentFinding(AGENT_FINDING),
    request: `/admin/agents/findings/${AGENT_FINDING}`,
    what: "這件事",
    wait: "等待連線以重新讀取這件事；恢復連線後會繼續讀取。",
    ready: "分割表輪替從來沒有成功過，已經超過兩個週期。",
    recovered: "recovered-finding-title",
    control: "shared",
  },
  {
    page: "proposal detail",
    route: `/admin/agents?proposal=${AGENT_PROPOSAL}`,
    key: queryKeys.admin.agentProposal(AGENT_PROPOSAL),
    request: `/admin/agents/proposals/${AGENT_PROPOSAL}`,
    what: "這個提案",
    wait: "等待連線以重新讀取這個提案；恢復連線後會繼續讀取。",
    ready: "分割表輪替從來沒有成功過，建議現在補跑一次。",
    recovered: "recovered-proposal-reason",
    control: "shared",
  },
  {
    page: "run detail",
    route: `/admin/agents?run=${AGENT_FAILED_RUN}`,
    key: queryKeys.admin.agentRun(AGENT_FAILED_RUN),
    request: `/admin/agents/runs/${AGENT_FAILED_RUN}`,
    what: "執行紀錄",
    wait: "等待連線以重新讀取執行紀錄；恢復連線後會繼續讀取。",
    ready: "CPU 使用率偏高。",
    recovered: "recovered-run-reason",
    control: "shared",
  },
];

function adminErrorRecoveryBody(row: AdminErrorRetryCase) {
  switch (row.page) {
    case "operator session":
      return { ...operatorMe, display_name: row.recovered };
    case "cost statistics":
    case "rosters":
    case "model call timeouts":
    case "exposure queue":
    case "agent runs":
      return adminRefreshBody(row.request, row.recovered);
    case "cost trend":
      return {
        ...ADMIN_TREND_COST,
        buckets: ADMIN_TREND_COST.buckets.map((bucket, index) =>
          index === 0 ? { ...bucket, total: 9_000_000 } : bucket,
        ),
      };
    case "dispatch status":
      return {
        ...ADMIN_DISPATCH,
        halts: ADMIN_DISPATCH.halts.map((halt) => ({ ...halt, reason: row.recovered })),
      };
    case "platform settings":
      return { ...ADMIN_SETTINGS, judge_panel: { enabled: true } };
    case "run settings":
      return {
        ...ADMIN_RUN_SETTINGS,
        continuation_rounds: { ...ADMIN_RUN_SETTINGS.continuation_rounds, rounds: 4 },
      };
    case "MCP tools":
      return {
        ...ADMIN_MCP_TOOLS,
        tools: ADMIN_MCP_TOOLS.tools.map((tool, index) =>
          index === 0 ? { ...tool, reference: row.recovered } : tool,
        ),
      };
    case "agent controls":
      return {
        ...ADMIN_AGENTS,
        agents: ADMIN_AGENTS.agents.map((agent) => ({ ...agent, purpose: row.recovered })),
      };
    case "agent run steps":
      return {
        ...ADMIN_AGENT_STEPS,
        steps: ADMIN_AGENT_STEPS.steps.map((step, index) =>
          index === 0 ? { ...step, tool: row.recovered } : step,
        ),
      };
    case "finding detail":
      return {
        ...ADMIN_AGENT_FINDING_DETAIL,
        finding: { ...ADMIN_AGENT_FINDING_DETAIL.finding, title: row.recovered },
      };
    case "proposal detail":
      return { ...ADMIN_AGENT_PROPOSAL, reason: row.recovered };
    case "run detail":
      return { ...ADMIN_AGENT_RUNS.runs[0], reason: row.recovered };
  }
}

const adminCachedRefreshes = [
  {
    page: "Agent 執行",
    route: "/admin/agents",
    key: queryKeys.admin.agentRuns,
    request: "/admin/agents/runs",
    subject: "Agent 執行",
    before: "cached-agent-run",
    after: "refreshed-agent-run",
  },
  {
    page: "提案",
    route: "/admin/agents",
    key: queryKeys.admin.agentProposalPage("proposed", 0),
    request: "/admin/agents/proposals?view=proposed&offset=0",
    subject: "提案",
    before: "cached-proposal-reason",
    after: "refreshed-proposal-reason",
  },
  {
    page: "成本統計",
    route: "/admin/cost-statistics",
    key: queryKeys.admin.costStatistics,
    request: "/admin/cost-statistics",
    subject: "成本統計",
    before: "40",
    after: "41",
  },
  {
    page: "待審",
    route: "/admin/exposure",
    key: queryKeys.admin.exposureQueue,
    request: "/admin/exposure-reviews",
    subject: "待審",
    before: "cached-publication",
    after: "refreshed-publication",
  },
  {
    page: "逾時設定",
    route: "/admin/model-budgets",
    key: queryKeys.admin.modelBudgets,
    request: "/admin/model-budgets",
    subject: "逾時設定",
    before: "cached-budget-reason",
    after: "refreshed-budget-reason",
  },
  {
    page: "名冊",
    route: "/admin/rosters",
    key: queryKeys.admin.rosters,
    request: "/admin/rosters",
    subject: "名冊",
    before: "cached-roster-identity",
    after: "refreshed-roster-identity",
  },
] as const;

function adminRefreshBody(url: string, marker: string): unknown {
  switch (url.split("?")[0]) {
    case "/admin/agents/runs":
      return {
        total: 1,
        runs: [
          {
            ...ADMIN_AGENT_RUNS.runs[0],
            status: "running",
            reason: marker,
            finished_at: undefined,
          },
        ],
      };
    case "/admin/agents/proposals":
      return {
        ...ADMIN_AGENT_PROPOSALS,
        proposals: ADMIN_AGENT_PROPOSALS.proposals.map((proposal) => ({
          ...proposal,
          reason: marker,
        })),
      };
    case "/admin/cost-statistics":
      return {
        ...ADMIN_COST_STATISTICS,
        statistics: ADMIN_COST_STATISTICS.statistics.map((statistic) =>
          statistic.kind === "review" ? { ...statistic, sample_count: Number(marker) } : statistic,
        ),
      };
    case "/admin/exposure-reviews":
      return {
        ...ADMIN_EXPOSURE_QUEUE,
        publications: ADMIN_EXPOSURE_QUEUE.publications.map((publication) => ({
          ...publication,
          name: marker,
          address: `/p/${publication.publisher}/${marker}`,
        })),
      };
    case "/admin/model-budgets":
      return {
        ...ADMIN_MODEL_BUDGETS,
        budgets: ADMIN_MODEL_BUDGETS.budgets.map((budget) => ({ ...budget, reason: marker })),
      };
    case "/admin/rosters":
      return { ...ADMIN_ROSTERS, beta_allowlist: [marker] };
    default:
      throw new Error(`unexpected cached admin refresh path: ${url}`);
  }
}

let box: HTMLDivElement;
let root: Root;
let router: ReturnType<typeof createAppRouter>;
const defaultOptions = queryClient.getDefaultOptions();

beforeEach(() => {
  queryClient.clear();
  queryClient.setDefaultOptions(defaultOptions);
  onlineManager.setOnline(true);
  router = createAppRouter();
  box = document.createElement("div");
  document.body.appendChild(box);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  queryClient.clear();
  queryClient.setDefaultOptions(defaultOptions);
  onlineManager.setOnline(true);
  box.remove();
  vi.unstubAllGlobals();
});

test.each(offlineReads)(
  "$page waits for network while offline and resumes when online",
  async (row) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    queryClient.setQueryData(queryKeys.me, ME);
    onlineManager.setOnline(false);
    const reads: string[] = [];
    const writes: string[] = [];
    vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
      const url = String(input).replace(/^https?:\/\/[^/]+/, "");
      reads.push(url);
      if (init?.method && init.method.toUpperCase() !== "GET") writes.push(init.method);
      const { body, status } = platformResponse(url);
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status,
          headers: { "Content-Type": "application/json" },
        }),
      );
    });

    router.update({ history: createMemoryHistory({ initialEntries: [row.route] }) });
    await act(async () => {
      root = createRoot(box);
      root.render(
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>,
      );
    });
    await pollUntil(
      () => queryClient.getQueryState(row.queryKey)?.fetchStatus === "paused",
      () => JSON.stringify(queryClient.getQueryState(row.queryKey)),
      DEFAULT_WAIT_MS,
    );

    const loading = box.querySelector('[role="status"][data-loading]');
    expect(loading?.textContent).toBe(row.wait);
    expect(box.querySelector(".loading-skeleton")).toBeNull();
    expect(box.textContent).not.toContain("找不到這個小工具");
    expect(reads.filter((url) => url === row.request)).toHaveLength(0);

    await act(async () => onlineManager.setOnline(true));
    await pollUntil(
      () => box.textContent?.includes(row.ready) === true,
      () => box.textContent,
      DEFAULT_WAIT_MS,
    );
    expect(box.textContent).not.toContain(row.wait);
    expect(box.textContent).not.toContain("找不到這個小工具");
    if (row.page === "packaging") {
      expect(box.querySelector("h1")?.textContent).toBe("小工具套件");
    }
    expect(reads.filter((url) => url === row.request)).toHaveLength(1);
    expect(writes).toEqual([]);
  },
);

test.each(runLabOfflineReads)(
  "$page waits for its own cold read while offline and resumes online",
  async (row) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    queryClient.setDefaultOptions({
      ...defaultOptions,
      queries: { ...defaultOptions.queries, staleTime: Infinity },
    });
    queryClient.setQueryData(queryKeys.me, ME);
    for (const [key, value] of row.seed ?? [])
      queryClient.setQueryData(key as readonly unknown[], value);
    onlineManager.setOnline(false);
    const reads: string[] = [];
    const writes: string[] = [];
    vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
      const url = String(input).replace(/^https?:\/\/[^/]+/, "");
      reads.push(url);
      const method = init?.method?.toUpperCase() ?? "GET";
      if (method !== "GET") writes.push(method);
      const { body, status } =
        url === "/suggestions/s1/diff"
          ? { body: { target_path: "SKILL.md", applicable: true, unified_diff: "" }, status: 200 }
          : row.page === "advanced run trace" && url === `/runs/${RUN}`
            ? { body: { ...RUNS.runs[0], status: "running" }, status: 200 }
            : row.page === "advanced run trace" && url === `/runs/${RUN}/trace`
              ? { body: { ...TRACE_GENERAL, status: "running" }, status: 200 }
              : platformResponse(url);
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status,
          headers: { "Content-Type": "application/json" },
        }),
      );
    });

    router.update({ history: createMemoryHistory({ initialEntries: [row.route] }) });
    await act(async () => {
      root = createRoot(box);
      root.render(
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>,
      );
    });
    if (row.action) {
      await pollUntil(
        () =>
          Array.from(box.querySelectorAll("button")).some((button) =>
            button.textContent?.includes(row.action),
          ),
        () => box.textContent,
        DEFAULT_WAIT_MS,
      );
      const action = Array.from(box.querySelectorAll("button")).find((button) =>
        button.textContent?.includes(row.action),
      );
      expect(action).toBeDefined();
      await act(async () => action?.click());
    }
    await pollUntil(
      () => queryClient.getQueryState(row.queryKey)?.fetchStatus === "paused",
      () => JSON.stringify(queryClient.getQueryState(row.queryKey)),
      DEFAULT_WAIT_MS,
    );

    expect(box.textContent).toContain(row.wait);
    expect(box.querySelector(".loading-skeleton")).toBeNull();
    expect(reads.filter((url) => url === row.request)).toHaveLength(0);
    expect(writes).toEqual([]);

    await act(async () => onlineManager.setOnline(true));
    await pollUntil(
      () =>
        queryClient.getQueryState(row.queryKey)?.status === "success" &&
        box.textContent?.includes(row.ready) === true &&
        !box.textContent?.includes(row.wait),
      () => box.textContent,
      DEFAULT_WAIT_MS,
    );
    expect(box.textContent).not.toContain(row.wait);
    expect(reads.filter((url) => url === row.request)).toHaveLength(1);
    expect(writes).toEqual([]);
  },
);

test("version diff waits for its cold request while offline and resumes online", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  queryClient.setQueryData(queryKeys.me, ME);
  onlineManager.setOnline(false);
  const reads: string[] = [];
  const writes: string[] = [];
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const url = String(input).replace(/^https?:\/\/[^/]+/, "");
    reads.push(url);
    const method = init?.method?.toUpperCase() ?? "GET";
    if (method !== "GET") writes.push(method);
    const { body, status } =
      url === COMPARISON.version_diff_url
        ? { body: VERSION_DIFF, status: 200 }
        : platformResponse(url);
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      }),
    );
  });

  await act(async () => {
    root = createRoot(box);
    root.render(
      <QueryClientProvider client={queryClient}>
        <VersionDiff url={COMPARISON.version_diff_url} />
      </QueryClientProvider>,
    );
  });
  await pollUntil(
    () =>
      queryClient.getQueryState(queryKeys.evaluation.versionDiff(COMPARISON.version_diff_url))
        ?.fetchStatus === "paused",
    () =>
      JSON.stringify(
        queryClient.getQueryState(queryKeys.evaluation.versionDiff(COMPARISON.version_diff_url)),
      ),
    DEFAULT_WAIT_MS,
  );
  expect(box.textContent).toContain("等待連線以讀取版本差異；恢復連線後會繼續讀取。");
  expect(box.querySelector(".loading-skeleton")).toBeNull();
  expect(reads.filter((url) => url === COMPARISON.version_diff_url)).toHaveLength(0);
  expect(writes).toEqual([]);

  await act(async () => onlineManager.setOnline(true));
  await pollUntil(
    () => box.textContent?.includes("SKILL.md") === true,
    () => box.textContent,
    DEFAULT_WAIT_MS,
  );
  expect(box.textContent).not.toContain("等待連線以讀取版本差異；恢復連線後會繼續讀取。");
  expect(reads.filter((url) => url === COMPARISON.version_diff_url)).toHaveLength(1);
  expect(writes).toEqual([]);
});

test("version diff keeps its failure visible while an offline retry is paused", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  onlineManager.setOnline(true);
  const reads: string[] = [];
  const writes: string[] = [];
  let targetReads = 0;
  let recovered = false;
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const url = String(input).replace(/^https?:\/\/[^/]+/, "");
    const method = init?.method?.toUpperCase() ?? "GET";
    reads.push(`${method} ${url}`);
    if (method !== "GET") writes.push(method);
    if (url === COMPARISON.version_diff_url) {
      targetReads += 1;
      if (targetReads === 2)
        return Promise.resolve(
          new Response(JSON.stringify({ error: "temporary read failure" }), {
            status: 503,
            headers: { "Content-Type": "application/json" },
          }),
        );
      return Promise.resolve(
        new Response(
          JSON.stringify(
            recovered
              ? { files: [{ path: "recovered.md", status: "modified", diff: "new content" }] }
              : VERSION_DIFF,
          ),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    }
    const { body, status } = platformResponse(url);
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      }),
    );
  });

  await act(async () => {
    root = createRoot(box);
    root.render(
      <QueryClientProvider client={queryClient}>
        <VersionDiff url={COMPARISON.version_diff_url} />
      </QueryClientProvider>,
    );
  });
  const key = queryKeys.evaluation.versionDiff(COMPARISON.version_diff_url);
  await pollUntil(
    () => box.textContent?.includes("SKILL.md") === true,
    () => box.textContent,
    DEFAULT_WAIT_MS,
  );

  await act(async () => queryClient.refetchQueries({ queryKey: key }));
  await pollUntil(
    () => queryClient.getQueryState(key)?.status === "error",
    () => JSON.stringify(queryClient.getQueryState(key)),
    DEFAULT_WAIT_MS,
  );
  expect(queryClient.getQueryState(key)?.data).toBeDefined();
  await pollUntil(
    () => box.querySelector('[role="alert"]') !== null,
    () => box.textContent,
    DEFAULT_WAIT_MS,
  );
  expect(box.querySelector('[role="alert"]')).not.toBeNull();
  const readsAfterError = targetReads;
  const retry = Array.from(box.querySelectorAll("button")).find(
    (button) => button.textContent === "再試一次",
  );
  expect(retry).toBeDefined();
  expect(retry!.disabled).toBe(false);

  await act(async () => onlineManager.setOnline(false));
  await act(async () => retry!.click());
  await pollUntil(
    () => queryClient.getQueryState(key)?.fetchStatus === "paused",
    () => JSON.stringify(queryClient.getQueryState(key)),
    DEFAULT_WAIT_MS,
  );
  await pollUntil(
    () => box.textContent?.includes("等待連線以重新讀取版本差異；恢復連線後會繼續讀取。") === true,
    () => box.textContent,
    DEFAULT_WAIT_MS,
  );
  expect(box.querySelector('[role="alert"]')).not.toBeNull();
  expect(retry!.disabled).toBe(true);
  expect(retry!.textContent).toBe("等待連線…");
  expect(box.textContent).not.toContain("SKILL.md");
  expect(queryClient.getQueryState(key)?.data).toBeDefined();
  expect(targetReads).toBe(readsAfterError);
  expect(writes).toEqual([]);

  recovered = true;
  await act(async () => onlineManager.setOnline(true));
  await pollUntil(
    () => box.textContent?.includes("recovered.md") === true,
    () => box.textContent,
    DEFAULT_WAIT_MS,
  );
  expect(box.textContent).not.toContain("等待連線以重新讀取版本差異；恢復連線後會繼續讀取。");
  expect(box.querySelector('[role="alert"]')).toBeNull();
  expect(targetReads).toBeGreaterThan(readsAfterError);
  expect(reads.every((read) => read.startsWith("GET "))).toBe(true);
  expect(writes).toEqual([]);
});

test.each(adminOfflineReads)(
  "$page shows paused query status offline and resumes the real read online",
  async (row) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    queryClient.setQueryData(queryKeys.me, operatorMe);
    if (row.seedRun)
      queryClient.setQueryData(
        queryKeys.admin.agentRun(AGENT_REPORT_RUN),
        ADMIN_AGENT_RUNS.runs[1],
      );
    onlineManager.setOnline(false);
    const reads: string[] = [];
    const writes: string[] = [];
    vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
      const url = String(input).replace(/^https?:\/\/[^/]+/, "");
      reads.push(url);
      const method = init?.method?.toUpperCase() ?? "GET";
      if (method !== "GET") writes.push(method);
      const response = platformResponse(url);
      const body = url === "/me" ? operatorMe : response.body;
      const { status } = response;
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status,
          headers: { "Content-Type": "application/json" },
        }),
      );
    });

    router.update({ history: createMemoryHistory({ initialEntries: [row.route] }) });
    await act(async () => {
      root = createRoot(box);
      root.render(
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>,
      );
    });
    await pollUntil(
      () => row.checks.every(({ key }) => queryClient.getQueryState(key)?.fetchStatus === "paused"),
      () => row.checks.map(({ key }) => queryClient.getQueryState(key)?.fetchStatus).join(","),
      DEFAULT_WAIT_MS,
    );

    if (row.wait) expect(box.textContent).toContain(row.wait);
    if ("tileWait" in row && row.tileWait)
      expect(
        Array.from(box.querySelectorAll(".admin-home-priority strong"), (item) => item.textContent),
      ).toEqual(Array(4).fill("等待連線…"));
    for (const check of row.checks) {
      if ("wait" in check && check.wait) expect(box.textContent).toContain(check.wait);
      expect(reads.filter((url) => url === check.request)).toHaveLength(0);
    }
    expect(box.querySelector(".loading-skeleton")).toBeNull();
    expect(writes).toEqual([]);

    await act(async () => onlineManager.setOnline(true));
    await pollUntil(
      () =>
        row.checks.every(({ key }) => queryClient.getQueryState(key)?.status === "success") &&
        (row.ready
          ? box.textContent?.includes(row.ready) === true
          : row.checks.every((check) => box.textContent?.includes(check.ready))),
      () =>
        `${row.checks.map(({ key }) => queryClient.getQueryState(key)?.status).join(",")}; ${box.textContent}`,
      DEFAULT_WAIT_MS,
    );
    for (const check of row.checks) {
      expect(reads.filter((url) => url === check.request)).toHaveLength(1);
      expect(box.textContent).toContain(check.ready);
    }
    if (row.wait) expect(box.textContent).not.toContain(row.wait);
    expect(writes).toEqual([]);
  },
);

function adminRetryButton(row: AdminErrorRetryCase, paused: boolean) {
  const buttons = Array.from(box.querySelectorAll<HTMLButtonElement>("button"));
  if (row.control === "none") return undefined;
  if (row.control === "agents") {
    const label = paused ? "等待連線…" : "重新整理 Agent 狀態";
    return Array.from(box.querySelectorAll<HTMLButtonElement>("#admin-agent-brake button")).find(
      (button) => button.textContent?.trim() === label,
    );
  }
  if (row.control === "trends")
    return buttons.find((button) => button.getAttribute("aria-label")?.includes("六組趨勢"));
  const label = paused
    ? "等待連線…"
    : (row.retryLabel ?? (row.control === "dispatch" ? "重新整理派送狀態" : "再試一次"));
  return buttons.find((button) => button.textContent?.trim() === label);
}

async function waitForPausedRead(key: readonly unknown[], wait: string) {
  await pollUntil(
    () =>
      queryClient.getQueryState(key)?.fetchStatus === "paused" &&
      box.textContent?.includes(wait) === true,
    () => `${queryClient.getQueryState(key)?.fetchStatus}; ${box.textContent}`,
    DEFAULT_WAIT_MS,
  );
}

const studioMe = { ...ME, features: { ...ME.features, creation_skill: true } };
const downloadArtifactId = DOWNLOADS.downloads[0].artifact_id;
type CachedSkillReadFailure = {
  page: string;
  route: string;
  key: readonly unknown[];
  request: string;
  status: number;
  what: string;
  wait: string;
  ready: string;
  waitCount?: number;
  openHistory?: boolean;
  noMeSeed?: boolean;
  seed?: [readonly unknown[], unknown][];
};

const cachedSkillReadFailures: CachedSkillReadFailure[] = [
  {
    page: "packaging unavailable skill",
    route: `/skills/${SKILL}/package`,
    key: queryKeys.skills.embedded(SKILL),
    request: `/api/skills/${SKILL}?view=embedded`,
    status: 404,
    what: "這個小工具",
    wait: "等待連線以重新讀取這個小工具；恢復連線後會繼續讀取。",
    ready: "正在打包 v2（最新版本）",
  },
  {
    page: "packaging temporary skill failure",
    route: `/skills/${SKILL}/package`,
    key: queryKeys.skills.embedded(SKILL),
    request: `/api/skills/${SKILL}?view=embedded`,
    status: 503,
    what: "這個小工具",
    wait: "等待連線以重新讀取這個小工具；恢復連線後會繼續讀取。",
    ready: "正在打包 v2（最新版本）",
  },
  {
    page: "download records",
    route: `/workspace/downloads?artifact=${downloadArtifactId}`,
    key: queryKeys.packaging.downloadRecords(downloadArtifactId),
    request: `/downloads/${downloadArtifactId}/records`,
    status: 503,
    what: "逐筆下載紀錄",
    wait: "等待連線以重新讀取逐筆下載紀錄；恢復連線後會繼續讀取。",
    ready: "tester",
    openHistory: true,
    seed: [[queryKeys.packaging.downloads, DOWNLOADS]],
  },
  {
    page: "unavailable skill detail",
    route: `/skills/${SKILL}`,
    key: queryKeys.skills.detail(SKILL),
    request: `/api/skills/${SKILL}`,
    status: 404,
    what: "這個小工具",
    wait: "等待連線以重新讀取這個小工具；恢復連線後會繼續讀取。",
    ready: "PDF Summariser",
  },
  {
    page: "temporary skill detail failure",
    route: `/skills/${SKILL}`,
    key: queryKeys.skills.detail(SKILL),
    request: `/api/skills/${SKILL}`,
    status: 503,
    what: "這個小工具",
    wait: "等待連線以重新讀取這個小工具；恢復連線後會繼續讀取。",
    ready: "PDF Summariser",
  },
  {
    page: "skill files",
    route: `/skills/${SKILL}/files`,
    key: queryKeys.skills.files(SKILL),
    request: `/api/skills/${SKILL}/files`,
    status: 503,
    what: "套件檔案清單",
    wait: "等待連線以重新讀取套件檔案清單；恢復連線後會繼續讀取。",
    ready: "SKILL.md",
  },
  {
    page: "skill version picker",
    route: `/skills/${SKILL}/package`,
    key: queryKeys.skills.versions(SKILL),
    request: `/skills/${SKILL}/versions`,
    status: 503,
    what: "版本清單",
    wait: "等待連線以重新讀取版本清單；恢復連線後會繼續讀取。",
    ready: "v2（最新）",
  },
  {
    page: "trial entry versions",
    route: `/skills/${SKILL}`,
    key: queryKeys.skills.versions(SKILL),
    request: `/skills/${SKILL}/versions`,
    status: 503,
    what: "這個小工具的版本",
    wait: "等待連線以重新讀取這個小工具的版本；恢復連線後會繼續讀取。",
    ready: "此小工具的測試題",
    waitCount: 2,
  },
  {
    page: "packaging entry versions",
    route: `/skills/${SKILL}`,
    key: queryKeys.skills.versions(SKILL),
    request: `/skills/${SKILL}/versions`,
    status: 503,
    what: "這個小工具的版本",
    wait: "等待連線以重新讀取這個小工具的版本；恢復連線後會繼續讀取。",
    ready: "打包並下載這個版本",
    waitCount: 2,
  },
  {
    page: "version deliverables",
    route: `/skills/${SKILL}/versions/${VERSION}`,
    key: queryKeys.packaging.downloads,
    request: "/downloads",
    status: 503,
    what: "這一版的交付套件",
    wait: "等待連線以重新讀取這一版的交付套件；恢復連線後會繼續讀取。",
    ready: "pdf-summariser-v2.zip",
    seed: [
      [
        queryKeys.skills.embedded(SKILL),
        platformResponse(`/api/skills/${SKILL}?view=embedded`).body,
      ],
      [queryKeys.skills.versions(SKILL), SKILL_VERSIONS],
    ],
  },
  {
    page: "version Studio history",
    route: `/skills/${SKILL}/versions/${VERSION}`,
    key: queryKeys.creation.sessionsForVersion(VERSION),
    request: `/creation-sessions?version_id=${VERSION}`,
    status: 503,
    what: "這個版本的 Studio 歷程",
    wait: "等待連線以重新讀取這個版本的 Studio 歷程；恢復連線後會繼續讀取。",
    ready: "沒有仍可開啟的 Studio 會話",
    seed: [
      [queryKeys.me, studioMe],
      [
        queryKeys.skills.embedded(SKILL),
        platformResponse(`/api/skills/${SKILL}?view=embedded`).body,
      ],
      [queryKeys.skills.versions(SKILL), SKILL_VERSIONS],
    ],
  },
  {
    page: "workspace home account",
    route: "/workspace",
    key: queryKeys.me,
    request: "/me",
    status: 503,
    what: "工作區首頁",
    wait: "等待連線以重新讀取工作區首頁；恢復連線後會繼續讀取。",
    ready: "工作台",
    noMeSeed: true,
  },
  {
    page: "workspace account",
    route: "/workspace/account",
    key: queryKeys.me,
    request: "/me",
    status: 503,
    what: "帳號資料",
    wait: "等待連線以重新讀取帳號資料；恢復連線後會繼續讀取。",
    ready: "帳號",
    noMeSeed: true,
  },
];

test.each(cachedSkillReadFailures)(
  "$page preserves its read failure while an offline retry is paused",
  async (row) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    if (!row.noMeSeed) queryClient.setQueryData(queryKeys.me, ME);
    for (const [key, value] of row.seed ?? []) queryClient.setQueryData(key, value);

    let phase: "healthy" | "failed" | "recovered" = "healthy";
    const reads: string[] = [];
    const writes: string[] = [];
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input).replace(/^https?:\/\/[^/]+/, "");
      const method = init?.method?.toUpperCase() ?? "GET";
      reads.push(`${method} ${url}`);
      if (method !== "GET") writes.push(method);
      if (url === row.request && phase === "failed")
        return Promise.resolve(
          new Response(JSON.stringify({ error: "temporary read failure" }), {
            status: row.status,
            headers: { "Content-Type": "application/json" },
          }),
        );
      if (url === row.request && row.page === "version Studio history")
        return Promise.resolve(
          new Response("[]", { status: 200, headers: { "Content-Type": "application/json" } }),
        );
      const { body, status } =
        url === "/me" ? { body: studioMe, status: 200 } : platformResponse(url);
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status,
          headers: { "Content-Type": "application/json" },
        }),
      );
    });

    router.update({ history: createMemoryHistory({ initialEntries: [row.route] }) });
    await act(async () => {
      root = createRoot(box);
      root.render(
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>,
      );
    });

    if (row.openHistory) {
      await pollUntil(
        () =>
          Array.from(box.querySelectorAll("summary")).some((item) =>
            item.textContent?.includes("誰下載過"),
          ),
        () => box.textContent,
        DEFAULT_WAIT_MS,
      );
      const summary = Array.from(box.querySelectorAll("summary")).find((item) =>
        item.textContent?.includes("誰下載過"),
      );
      await act(async () => summary?.click());
    }

    await pollUntil(
      () =>
        queryClient.getQueryState(row.key)?.status === "success" &&
        box.textContent?.includes(row.ready) === true,
      () => `${queryClient.getQueryState(row.key)?.status}; ${box.textContent}`,
      DEFAULT_WAIT_MS,
    );
    const readsBeforeFailure = reads.filter((read) => read === `GET ${row.request}`).length;
    expect(readsBeforeFailure).toBeGreaterThan(0);

    phase = "failed";
    await act(async () => queryClient.refetchQueries({ queryKey: row.key }));
    await pollUntil(
      () =>
        queryClient.getQueryState(row.key)?.status === "error" &&
        queryClient.getQueryState(row.key)?.fetchStatus === "idle",
      () => `${queryClient.getQueryState(row.key)?.status}; ${box.textContent}`,
      DEFAULT_WAIT_MS,
    );
    expect(queryClient.getQueryState(row.key)?.data).toBeDefined();
    const readsAfterFailure = reads.filter((read) => read === `GET ${row.request}`).length;

    await act(async () => onlineManager.setOnline(false));
    await act(async () => queryClient.refetchQueries({ queryKey: row.key }));
    const wait = row.wait;
    await waitForPausedRead(row.key, wait);
    expect(box.textContent?.split(wait).length - 1).toBe(row.waitCount ?? 1);
    expect(queryClient.getQueryState(row.key)?.status).toBe("error");
    expect(queryClient.getQueryState(row.key)?.data).toBeDefined();
    expect(reads.filter((read) => read === `GET ${row.request}`)).toHaveLength(readsAfterFailure);
    expect(reads.every((read) => read.startsWith("GET "))).toBe(true);
    expect(writes).toEqual([]);

    phase = "recovered";
    await act(async () => onlineManager.setOnline(true));
    await pollUntil(
      () =>
        queryClient.getQueryState(row.key)?.status === "success" &&
        queryClient.getQueryState(row.key)?.fetchStatus === "idle" &&
        !box.textContent?.includes(wait),
      () => `${queryClient.getQueryState(row.key)?.status}; ${box.textContent}`,
      DEFAULT_WAIT_MS,
    );
    expect(reads.filter((read) => read === `GET ${row.request}`).length).toBeGreaterThan(
      readsAfterFailure,
    );
    expect(writes).toEqual([]);
  },
);

test.each(adminErrorRetries)(
  "$page keeps its error visible while an offline retry is paused",
  async (row) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    if (!row.session) queryClient.setQueryData(queryKeys.me, operatorMe);
    let failNext = false;
    let recovered = false;
    const reads: string[] = [];
    const writes: string[] = [];
    vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
      const url = String(input).replace(/^https?:\/\/[^/]+/, "");
      const method = init?.method?.toUpperCase() ?? "GET";
      reads.push(`${method} ${url}`);
      if (method !== "GET") writes.push(method);
      if (url === row.request && failNext) {
        failNext = false;
        return Promise.resolve(
          new Response(JSON.stringify({ error: "temporary read failure" }), {
            status: 503,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }
      if (url === row.request && recovered)
        return Promise.resolve(
          new Response(JSON.stringify(adminErrorRecoveryBody(row)), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      const { body, status } =
        url === "/me" ? { body: operatorMe, status: 200 } : platformResponse(url);
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status,
          headers: { "Content-Type": "application/json" },
        }),
      );
    });

    router.update({ history: createMemoryHistory({ initialEntries: [row.route] }) });
    await act(async () => {
      root = createRoot(box);
      root.render(
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>,
      );
    });
    await pollUntil(
      () =>
        queryClient.getQueryState(row.key)?.status === "success" &&
        box.textContent?.includes(row.ready) === true,
      () => `${queryClient.getQueryState(row.key)?.status}; ${box.textContent}`,
      DEFAULT_WAIT_MS,
    );
    const readsBeforeError = reads.filter((read) => read === `GET ${row.request}`).length;
    expect(readsBeforeError).toBeGreaterThan(0);

    failNext = true;
    await act(async () => queryClient.refetchQueries({ queryKey: row.key }));
    await pollUntil(
      () =>
        queryClient.getQueryState(row.key)?.status === "error" &&
        queryClient.getQueryState(row.key)?.fetchStatus === "idle",
      () => `${queryClient.getQueryState(row.key)?.status}; ${box.textContent}`,
      DEFAULT_WAIT_MS,
    );
    expect(queryClient.getQueryState(row.key)?.data).toBeDefined();
    await pollUntil(
      () => box.querySelector('[role="alert"]') !== null,
      () => box.textContent,
      DEFAULT_WAIT_MS,
    );
    const readsAfterError = reads.filter((read) => read === `GET ${row.request}`).length;

    const retry = adminRetryButton(row, false);
    if (row.control !== "none") expect(retry).toBeDefined();
    if (retry) expect(retry.disabled).toBe(false);
    await act(async () => onlineManager.setOnline(false));
    if (row.control === "none") {
      await act(async () => queryClient.refetchQueries({ queryKey: row.key }));
    } else {
      await act(async () => retry?.click());
    }
    await waitForPausedRead(row.key, row.wait);
    expect(box.querySelector('[role="alert"]')).not.toBeNull();
    expect(queryClient.getQueryState(row.key)?.status).toBe("error");
    expect(queryClient.getQueryState(row.key)?.data).toBeDefined();
    if (row.control !== "none") {
      const pausedButton = adminRetryButton(row, true);
      expect(pausedButton?.textContent?.trim()).toBe("等待連線…");
      expect(pausedButton?.disabled).toBe(true);
    }
    expect(reads.filter((read) => read === `GET ${row.request}`)).toHaveLength(readsAfterError);
    expect(reads.every((read) => read.startsWith("GET "))).toBe(true);
    expect(writes).toEqual([]);

    recovered = true;
    await act(async () => onlineManager.setOnline(true));
    await pollUntil(
      () =>
        queryClient.getQueryState(row.key)?.status === "success" &&
        queryClient.getQueryState(row.key)?.fetchStatus === "idle" &&
        box.textContent?.includes(row.recovered) === true &&
        !box.textContent?.includes(row.wait),
      () => `${queryClient.getQueryState(row.key)?.status}; ${box.textContent}`,
      DEFAULT_WAIT_MS,
    );
    expect(reads.filter((read) => read === `GET ${row.request}`).length).toBeGreaterThan(
      readsAfterError,
    );
    expect(writes).toEqual([]);
  },
);

test("an Agent row waits before its post-mutation state can be confirmed", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  queryClient.setQueryData(queryKeys.me, operatorMe);
  let failNextAgentRead = false;
  let mutationSucceeded = false;
  const reads: string[] = [];
  const writes: string[] = [];
  const changedAgent = { ...ADMIN_AGENTS.agents[0], enabled: false };
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const url = String(input).replace(/^https?:\/\/[^/]+/, "");
    const method = init?.method?.toUpperCase() ?? "GET";
    reads.push(`${method} ${url}`);
    if (method !== "GET") writes.push(method);
    if (url === "/admin/agents/daily-report/enabled" && method === "PUT") {
      mutationSucceeded = true;
      failNextAgentRead = true;
      return Promise.resolve(
        new Response(JSON.stringify(changedAgent), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    if (url === "/admin/agents" && failNextAgentRead) {
      failNextAgentRead = false;
      return Promise.resolve(
        new Response(JSON.stringify({ error: "temporary read failure" }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    const response =
      url === "/admin/agents" && mutationSucceeded
        ? { body: { agents: [changedAgent] }, status: 200 }
        : url === "/me"
          ? { body: operatorMe, status: 200 }
          : platformResponse(url);
    return Promise.resolve(
      new Response(JSON.stringify(response.body), {
        status: response.status,
        headers: { "Content-Type": "application/json" },
      }),
    );
  });

  router.update({ history: createMemoryHistory({ initialEntries: ["/admin/agents"] }) });
  await act(async () => {
    root = createRoot(box);
    root.render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
  });
  await pollUntil(
    () =>
      queryClient.getQueryState(queryKeys.admin.agents)?.status === "success" &&
      box.textContent?.includes("daily-report") === true,
    () => `${queryClient.getQueryState(queryKeys.admin.agents)?.status}; ${box.textContent}`,
    DEFAULT_WAIT_MS,
  );

  const note = box.querySelector<HTMLTextAreaElement>("#admin-agent-daily-report-note");
  const disable = Array.from(box.querySelectorAll<HTMLButtonElement>("button")).find(
    (button) => button.textContent?.trim() === "停用 daily-report",
  );
  expect(note).not.toBeNull();
  expect(disable).toBeDefined();
  await act(async () => {
    if (note) {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(note), "value")!.set!.call(
        note,
        "operator confirmed the finding",
      );
      note.dispatchEvent(new Event("input", { bubbles: true }));
      note.closest("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    }
  });
  await pollUntil(
    () =>
      queryClient.getQueryState(queryKeys.admin.agents)?.status === "error" &&
      box.querySelector('[role="alert"]') !== null,
    () => `${queryClient.getQueryState(queryKeys.admin.agents)?.status}; ${box.textContent}`,
    DEFAULT_WAIT_MS,
  );
  expect(writes).toEqual(["PUT"]);
  const readsBeforePause = reads.filter((read) => read === "GET /admin/agents").length;
  const agentRefresh = () =>
    Array.from(
      box.querySelectorAll<HTMLButtonElement>("#admin-agent-controls .download-item button"),
    ).find((button) =>
      ["重新整理此 Agent", "等待連線…"].includes(button.textContent?.trim() ?? ""),
    );
  expect(agentRefresh()?.textContent?.trim()).toBe("重新整理此 Agent");

  await act(async () => onlineManager.setOnline(false));
  await act(async () => agentRefresh()?.click());
  await waitForPausedRead(queryKeys.admin.agents, "等待連線…");
  expect(agentRefresh()?.disabled).toBe(true);
  expect(reads.filter((read) => read === "GET /admin/agents")).toHaveLength(readsBeforePause);
  expect(writes).toEqual(["PUT"]);

  await act(async () => onlineManager.setOnline(true));
  await pollUntil(
    () =>
      queryClient.getQueryState(queryKeys.admin.agents)?.status === "success" &&
      queryClient.getQueryState(queryKeys.admin.agents)?.fetchStatus === "idle" &&
      box.textContent?.includes("已停用，執行中的那一次會在下一步之前停下。") === true,
    () => `${queryClient.getQueryState(queryKeys.admin.agents)?.status}; ${box.textContent}`,
    DEFAULT_WAIT_MS,
  );
  expect(box.textContent).not.toContain("等待連線以重新讀取Agent 控制；恢復連線後會繼續讀取。");
  expect(reads.filter((read) => read === "GET /admin/agents").length).toBeGreaterThan(
    readsBeforePause,
  );
  expect(writes).toEqual(["PUT"]);
});

test.each(adminCachedRefreshes)(
  "$page keeps a cached list identifiable while its refresh is paused",
  async (row) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    queryClient.setQueryData(queryKeys.me, operatorMe);
    let activeMarker: string = row.before;
    const reads: string[] = [];
    const writes: string[] = [];
    vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
      const url = String(input).replace(/^https?:\/\/[^/]+/, "");
      reads.push(url);
      const method = init?.method?.toUpperCase() ?? "GET";
      if (method !== "GET") writes.push(method);
      const { body, status } = platformResponse(url);
      const payload =
        url === row.request
          ? adminRefreshBody(url, activeMarker)
          : url === "/me"
            ? operatorMe
            : body;
      return Promise.resolve(
        new Response(JSON.stringify(payload), {
          status,
          headers: { "Content-Type": "application/json" },
        }),
      );
    });

    router.update({ history: createMemoryHistory({ initialEntries: [row.route] }) });
    await act(async () => {
      root = createRoot(box);
      root.render(
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>,
      );
    });
    await pollUntil(
      () =>
        queryClient.getQueryState(row.key)?.status === "success" &&
        box.textContent?.includes(row.before) === true,
      () => `${queryClient.getQueryState(row.key)?.status}; ${box.textContent}`,
      DEFAULT_WAIT_MS,
    );
    const refreshButton = () =>
      Array.from(box.querySelectorAll<HTMLParagraphElement>("p.note"))
        .find(
          (note) =>
            note.textContent?.includes(row.subject) && note.querySelector("button") !== null,
        )
        ?.querySelector<HTMLButtonElement>("button") ?? null;
    await pollUntil(
      () => refreshButton()?.textContent?.trim() === "重新整理",
      () => box.textContent,
      DEFAULT_WAIT_MS,
    );
    expect(refreshButton()?.disabled).toBe(false);
    const readsBeforePause = reads.filter((url) => url === row.request).length;
    expect(readsBeforePause).toBeGreaterThan(0);

    await act(async () => onlineManager.setOnline(false));
    const button = refreshButton();
    if (!button) throw new Error(`missing ${row.subject} freshness control`);
    await act(async () => button.click());
    await pollUntil(
      () => queryClient.getQueryState(row.key)?.fetchStatus === "paused",
      () => `${queryClient.getQueryState(row.key)?.fetchStatus}; ${box.textContent}`,
      DEFAULT_WAIT_MS,
    );
    await pollUntil(
      () => refreshButton()?.textContent?.trim() === "等待連線…",
      () => box.textContent,
      DEFAULT_WAIT_MS,
    );
    expect(refreshButton()?.disabled).toBe(true);
    expect(box.textContent).toContain(row.before);
    expect(reads.filter((url) => url === row.request)).toHaveLength(readsBeforePause);
    expect(writes).toEqual([]);

    activeMarker = row.after;
    await act(async () => onlineManager.setOnline(true));
    await pollUntil(
      () =>
        queryClient.getQueryState(row.key)?.fetchStatus === "idle" &&
        queryClient.getQueryState(row.key)?.status === "success" &&
        box.textContent?.includes(row.after) === true &&
        refreshButton()?.textContent?.trim() === "重新整理" &&
        refreshButton()?.disabled === false,
      () => `${queryClient.getQueryState(row.key)?.fetchStatus}; ${box.textContent}`,
      DEFAULT_WAIT_MS,
    );
    expect(box.textContent).not.toContain("等待連線…");
    expect(reads.filter((url) => url === row.request).length).toBeGreaterThan(readsBeforePause);
    expect(writes).toEqual([]);
  },
);

test("admin permission check names offline wait before reading the operator session", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  onlineManager.setOnline(false);
  const reads: string[] = [];
  vi.stubGlobal("fetch", (input: string) => {
    const url = String(input).replace(/^https?:\/\/[^/]+/, "");
    reads.push(url);
    const { body, status } = platformResponse(url);
    const payload = url === "/me" ? { ...(body as object), operator: true } : body;
    return Promise.resolve(new Response(JSON.stringify(payload), { status }));
  });
  router.update({ history: createMemoryHistory({ initialEntries: ["/admin/rosters"] }) });
  await act(async () => {
    root = createRoot(box);
    root.render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
  });
  await pollUntil(
    () => queryClient.getQueryState(queryKeys.me)?.fetchStatus === "paused",
    () => JSON.stringify(queryClient.getQueryState(queryKeys.me)),
    DEFAULT_WAIT_MS,
  );
  expect(box.querySelector('[role="status"][data-loading]')?.textContent).toBe(
    "等待連線以讀取後台權限；恢復連線後會繼續讀取。",
  );
  expect(box.querySelector(".loading-skeleton")).toBeNull();
  expect(reads).toEqual([]);

  await act(async () => onlineManager.setOnline(true));
  await pollUntil(
    () => box.textContent?.includes("11111111-1111-1111-1111-111111111111") === true,
    () => box.textContent,
    DEFAULT_WAIT_MS,
  );
  expect(reads.filter((url) => url === "/me")).toHaveLength(1);
  expect(reads.filter((url) => url === "/admin/rosters")).toHaveLength(1);
});

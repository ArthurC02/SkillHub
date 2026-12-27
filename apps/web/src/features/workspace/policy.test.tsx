import { StrictMode, act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { onlineManager, QueryClientProvider } from "@tanstack/react-query";
import { queryKeys } from "../../core/api/queryKeys";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { queryClient } from "../../core/api/queryClient";
import { DataPolicy } from "./policy/DataPolicy.page";
import { DEFAULT_WAIT_MS, pollUntil } from "../../testing/poll";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  onlineManager.setOnline(true);
  queryClient.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container.remove();
  vi.unstubAllGlobals();
  onlineManager.setOnline(true);
});

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children }: { to: string; children?: unknown }) => (
    <a href={to}>{children as never}</a>
  ),
}));

function json(body: unknown, status = 200) {
  return Promise.resolve(
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }),
  );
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
  await pollUntil(settled, () => container.textContent, 2000);
}

const text = () => container.textContent ?? "";

const EVENTS = [
  {
    name: "search_performed",
    when: "a search is submitted",
    attributes: ["query_length", "query_language"],
    not_recorded: "not one word of the query itself",
  },
];

const FEEDBACK = {
  what: "由已登入的參與者在 POST /feedback 送出的回報（BETA-003/004/005）",
  collected: ["kind", "message", "page_path", "run_id"],
  free_text:
    "message 是參與者自己寫的自由文字，最多 2000 字，不遮罩、不摘要、不截斷。page_path（最多 512 字元，只收路由、不收查詢字串）與 build_id（最多 64 字元）由網頁自動帶上，但伺服器只檢查格式與長度，所以同樣可能存下任意文字，帳號刪除後也一樣保留",
  page_path: "他當時所在的路由，從不是完整網址：查詢字串可能帶個資，這個管道不收",
  run_id: "他當時看的試跑紀錄（若有），而且只在確認是他自己的試跑紀錄之後",
  on_account_deletion:
    "去識別而不是刪除：workspace_id 與 user_id 設為 NULL，文字保留（產品分析與稽核邊界的範圍複審建立在人們說了什麼之上，帳號刪除不能悄悄撤回已被計入的回報）",
  retention_days: null,
  note: "這個部署沒有設定回報的保存期限（FEEDBACK_RETENTION 未設），所以這些回報會一直保留，直到設定期限並執行 maintenance purge-feedback",
};

test("O11Y-004 an unconfigured deployment says 目前不收集 rather than a proposed number", async () => {
  vi.stubGlobal("fetch", () =>
    json({
      collecting: false,
      retention_days: 0,
      events: EVENTS,
      note: "no free-text column",
      feedback: FEEDBACK,
    }),
  );
  await render(<DataPolicy />, () => text().includes("目前不收集"));

  expect(text()).toContain("一列都不寫");
  expect(text()).not.toContain("180");
  expect(text()).not.toContain("到期後刪除");
  expect(text()).toContain("search_performed");
  expect(text()).toContain("query_length");
});

test("O11Y-004 a collecting deployment states the window it actually applies", async () => {
  vi.stubGlobal("fetch", () =>
    json({
      collecting: true,
      retention_days: 180,
      events: EVENTS,
      note: "no free-text column",
      feedback: FEEDBACK,
    }),
  );
  await render(<DataPolicy />, () => text().includes("180"));

  expect(text()).toContain("180 天");
  expect(text()).not.toContain("目前不收集");
  expect(text()).toContain("not one word of the query itself");
});

test("O11Y-004 a failed read is a failed read, never an implied 'nothing is collected'", async () => {
  vi.stubGlobal("fetch", () => json({ error: "boom" }, 500));
  await render(<DataPolicy />, () => text().includes("無法讀取分析事件政策"));

  expect(text()).toContain("讀不到不等於沒有收集");
  expect(text()).not.toContain("目前不收集");
  expect(text()).not.toContain("boom");
});

test("丙-154② the feedback data class is disclosed with the server's own sentences", async () => {
  vi.stubGlobal("fetch", () =>
    json({
      collecting: false,
      retention_days: 0,
      events: EVENTS,
      note: "no free-text column",
      feedback: FEEDBACK,
    }),
  );
  await render(<DataPolicy />, () => text().includes("回報問題的資料"));

  expect(text()).toContain(FEEDBACK.what);
  for (const column of FEEDBACK.collected) {
    expect(text()).toContain(column);
  }
  expect(text()).toContain(FEEDBACK.free_text);
  expect(text()).toContain(FEEDBACK.page_path);
  expect(text()).toContain(FEEDBACK.run_id);
  expect(text()).toContain(FEEDBACK.on_account_deletion);
  expect(text()).toContain("尚未定值");
  expect(text()).toContain(FEEDBACK.note);
});

test("丙-154② a configured retention window prints the number, not 尚未定值", async () => {
  vi.stubGlobal("fetch", () =>
    json({
      collecting: false,
      retention_days: 0,
      events: EVENTS,
      note: "no free-text column",
      feedback: { ...FEEDBACK, retention_days: 90, note: undefined },
    }),
  );
  await render(<DataPolicy />, () => text().includes("回報問題的資料"));

  expect(text()).toContain("90 天");
  expect(text()).not.toContain("尚未定值");
});

test("a paused cached policy is withheld until the server confirms the current policy", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const calls: { method: string; url: string }[] = [];
  let recovered = false;
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const url = String(input).replace(/^https?:\/\/[^/]+/, "");
    const method = init?.method?.toUpperCase() ?? "GET";
    calls.push({ method, url });
    return json(
      recovered
        ? {
            collecting: true,
            retention_days: 90,
            events: [{ ...EVENTS[0], name: "recovered_policy_event" }],
            note: "recovered policy note",
            feedback: { ...FEEDBACK, retention_days: 90 },
          }
        : {
            collecting: false,
            retention_days: 0,
            events: EVENTS,
            note: "no free-text column",
            feedback: FEEDBACK,
          },
    );
  });

  await render(
    <DataPolicy />,
    () =>
      queryClient.getQueryState(queryKeys.dataRetentionPolicy)?.status === "success" &&
      text().includes("目前不收集") &&
      text().includes("search_performed"),
  );
  const readsBeforePause = calls.filter((call) => call.url === "/policy/data-retention").length;
  await act(async () => onlineManager.setOnline(false));
  await act(async () => queryClient.refetchQueries({ queryKey: queryKeys.dataRetentionPolicy }));
  await pollUntil(
    () => queryClient.getQueryState(queryKeys.dataRetentionPolicy)?.fetchStatus === "paused",
    () => `${queryClient.getQueryState(queryKeys.dataRetentionPolicy)?.fetchStatus}; ${text()}`,
    DEFAULT_WAIT_MS,
  );

  const waiting = "等待連線以讀取分析事件政策；恢復連線後會繼續讀取。";
  await pollUntil(
    () => text().includes(waiting),
    () => text(),
    DEFAULT_WAIT_MS,
  );
  expect(text()).not.toContain("目前不收集");
  expect(text()).not.toContain("search_performed");
  expect(container.querySelector(".loading-skeleton")).toBeNull();
  expect(calls.filter((call) => call.url === "/policy/data-retention")).toHaveLength(
    readsBeforePause,
  );

  recovered = true;
  await act(async () => onlineManager.setOnline(true));
  await pollUntil(
    () =>
      queryClient.getQueryState(queryKeys.dataRetentionPolicy)?.status === "success" &&
      text().includes("recovered_policy_event") &&
      text().includes("90 天") &&
      !text().includes(waiting),
    () => `${queryClient.getQueryState(queryKeys.dataRetentionPolicy)?.status}; ${text()}`,
    DEFAULT_WAIT_MS,
  );
  expect(calls.filter((call) => call.url === "/policy/data-retention").length).toBeGreaterThan(
    readsBeforePause,
  );
  expect(calls.every((call) => call.method === "GET")).toBe(true);
});

test("a cached policy error stays visible while its offline retry is paused", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const calls: { method: string; url: string }[] = [];
  let failNext = false;
  let recovered = false;
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const url = String(input).replace(/^https?:\/\/[^/]+/, "");
    const method = init?.method?.toUpperCase() ?? "GET";
    calls.push({ method, url });
    if (url === "/policy/data-retention" && failNext) {
      failNext = false;
      return json({ error: "temporary policy failure" }, 503);
    }
    return json(
      recovered
        ? {
            collecting: true,
            retention_days: 90,
            events: [{ ...EVENTS[0], name: "recovered_error_policy_event" }],
            note: "recovered policy note",
            feedback: { ...FEEDBACK, retention_days: 90 },
          }
        : {
            collecting: false,
            retention_days: 0,
            events: EVENTS,
            note: "no free-text column",
            feedback: FEEDBACK,
          },
    );
  });

  await render(
    <DataPolicy />,
    () =>
      queryClient.getQueryState(queryKeys.dataRetentionPolicy)?.status === "success" &&
      text().includes("目前不收集") &&
      text().includes("search_performed"),
  );
  expect(text()).toContain("目前不收集");
  failNext = true;
  await act(async () => queryClient.refetchQueries({ queryKey: queryKeys.dataRetentionPolicy }));
  await pollUntil(
    () => queryClient.getQueryState(queryKeys.dataRetentionPolicy)?.status === "error",
    () => `${queryClient.getQueryState(queryKeys.dataRetentionPolicy)?.status}; ${text()}`,
    DEFAULT_WAIT_MS,
  );
  expect(queryClient.getQueryState(queryKeys.dataRetentionPolicy)?.data).toBeDefined();
  await pollUntil(
    () => container.querySelector('[role="alert"]') !== null,
    () => text(),
    DEFAULT_WAIT_MS,
  );
  expect(text()).not.toContain("目前不收集");
  expect(text()).not.toContain("search_performed");

  const readsAfterError = calls.filter((call) => call.url === "/policy/data-retention").length;
  await act(async () => onlineManager.setOnline(false));
  await act(async () => queryClient.refetchQueries({ queryKey: queryKeys.dataRetentionPolicy }));
  await pollUntil(
    () => queryClient.getQueryState(queryKeys.dataRetentionPolicy)?.fetchStatus === "paused",
    () => `${queryClient.getQueryState(queryKeys.dataRetentionPolicy)?.fetchStatus}; ${text()}`,
    DEFAULT_WAIT_MS,
  );
  const waiting = "等待連線以重新讀取分析事件政策；恢復連線後會繼續讀取。";
  await pollUntil(
    () => text().includes(waiting),
    () => text(),
    DEFAULT_WAIT_MS,
  );
  expect(container.querySelector('[role="alert"]')).not.toBeNull();
  expect(
    Array.from(container.querySelectorAll('[role="status"]')).filter(
      (status) => status.textContent === waiting,
    ),
  ).toHaveLength(1);
  expect(text()).not.toContain("目前不收集");
  expect(text()).not.toContain("search_performed");
  expect(container.querySelector(".loading-skeleton")).toBeNull();
  expect(calls.filter((call) => call.url === "/policy/data-retention")).toHaveLength(
    readsAfterError,
  );

  recovered = true;
  await act(async () => onlineManager.setOnline(true));
  await pollUntil(
    () =>
      queryClient.getQueryState(queryKeys.dataRetentionPolicy)?.status === "success" &&
      text().includes("recovered_error_policy_event") &&
      text().includes("90 天") &&
      !text().includes(waiting),
    () => `${queryClient.getQueryState(queryKeys.dataRetentionPolicy)?.status}; ${text()}`,
    DEFAULT_WAIT_MS,
  );
  expect(calls.filter((call) => call.url === "/policy/data-retention").length).toBeGreaterThan(
    readsAfterError,
  );
  expect(calls.every((call) => call.method === "GET")).toBe(true);
});

test("offline retention policy names the paused read and resumes it when online", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const calls: string[] = [];
  vi.stubGlobal("fetch", (input: string) => {
    const url = String(input).replace(/^https?:\/\/[^/]+/, "");
    calls.push(url);
    return json({
      collecting: false,
      retention_days: 0,
      events: EVENTS,
      note: "no free-text column",
      feedback: FEEDBACK,
    });
  });
  onlineManager.setOnline(false);

  await render(
    <DataPolicy />,
    () => queryClient.getQueryState(queryKeys.dataRetentionPolicy)?.fetchStatus === "paused",
  );

  const waiting = "等待連線以讀取分析事件政策；恢復連線後會繼續讀取。";
  expect(text()).toContain(waiting);
  expect(container.querySelector(".loading-skeleton")).toBeNull();
  expect(calls).toEqual([]);

  await act(async () => onlineManager.setOnline(true));
  await pollUntil(
    () => text().includes("search_performed") && !text().includes(waiting),
    () => text(),
    DEFAULT_WAIT_MS,
  );
  expect(calls).toEqual(["/policy/data-retention"]);
  expect(text()).toContain("search_performed");
  expect(text()).not.toContain(waiting);
});

import { StrictMode, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { onlineManager, QueryClientProvider, focusManager } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { queryClient } from "../../core/api/queryClient";
import { queryKeys } from "../../core/api/queryKeys";
import { RunTrace } from "./trace/RunTrace.page";
import { InFlight } from "./trace/components/InFlight";
import type { TraceAdvanced, TraceSummary } from "./trace.service";
import { DEFAULT_WAIT_MS, pollUntil } from "../../testing/poll";
import {
  RUN_DETAIL,
  RUN_ARTIFACTS,
  SKILL,
  VERSION,
  TEST_CASE,
} from "../../testing/fixtures/platform";

let container: HTMLDivElement;
let root: Root;
const scrollIntoView = HTMLElement.prototype.scrollIntoView;

beforeEach(() => {
  HTMLElement.prototype.scrollIntoView = vi.fn();
  onlineManager.setOnline(true);
  queryClient.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  onlineManager.setOnline(true);
  container.remove();
  vi.unstubAllGlobals();
  if (scrollIntoView) HTMLElement.prototype.scrollIntoView = scrollIntoView;
  else delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
});

const navigations: { to?: string; params?: unknown }[] = [];
const searchListeners = new Set<() => void>();
let search: Record<string, string | undefined> = {};
let routeRunId = "9b1d4f2e-77c3-4a2b-8f10-3c9e5a6b7d20";

function setSearch(next: Record<string, string | undefined>) {
  search = next;
  for (const listener of searchListeners) listener();
}

vi.mock("@tanstack/react-router", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useParams: () => ({ runId: routeRunId }),
    useSearch: () =>
      useSyncExternalStore(
        (listener: () => void) => {
          searchListeners.add(listener);
          return () => searchListeners.delete(listener);
        },
        () => search,
      ),
    useNavigate: () => (options: { to?: string; params?: unknown; search?: unknown }) => {
      if (options.search === undefined) {
        navigations.push({ to: options.to, params: options.params });
        return Promise.resolve();
      }
      const next =
        typeof options.search === "function"
          ? (options.search as (prev: typeof search) => typeof search)(search)
          : (options.search as typeof search);
      setSearch({ ...next });
      return Promise.resolve();
    },
    Link: ({
      to,
      params,
      search: linkSearch,
      children,
    }: {
      to: string;
      params?: Record<string, string>;
      search?: Record<string, string | undefined>;
      children?: unknown;
    }) => {
      const path = Object.entries(params ?? {}).reduce(
        (value, [key, id]) => value.replace(`$${key}`, id),
        to,
      );
      const query = new URLSearchParams(
        Object.entries(linkSearch ?? {}).filter(
          (entry): entry is [string, string] => entry[1] !== undefined,
        ),
      );
      return <a href={`${path}${query.size ? `?${query}` : ""}`}>{children as never}</a>;
    },
  };
});

beforeEach(() => {
  routeRunId = summary.run_id;
  setSearch({});
  navigations.length = 0;
});

function stubTrace(
  general: TraceSummary,
  advanced: TraceAdvanced | ((url: string) => TraceAdvanced),
  run?: Record<string, unknown>,
) {
  vi.stubGlobal("fetch", (input: string) => {
    const url = String(input);
    if (/\/runs\/[^/?]+$/.test(url.split("?")[0])) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            ...RUN_DETAIL,
            run_id: general.run_id,
            status: general.status,
            ...run,
          }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          },
        ),
      );
    }
    if (url.includes("/artifacts")) {
      return Promise.resolve(
        new Response(JSON.stringify({ artifacts: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    if (url.includes("/evaluation") || url.includes("/suggestions")) {
      return Promise.resolve(
        new Response(JSON.stringify({ error: "not found" }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    const body = url.includes("mode=advanced")
      ? typeof advanced === "function"
        ? advanced(url)
        : advanced
      : general;
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
  });
}

async function render() {
  await act(async () => {
    root = createRoot(container);
    root.render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <RunTrace />
        </QueryClientProvider>
      </StrictMode>,
    );
  });
  await waitFor(() => container.querySelector("[data-loading]") === null);
}

function waitFor(done: () => boolean, timeoutMs = DEFAULT_WAIT_MS) {
  return pollUntil(done, () => container.textContent, timeoutMs);
}

const summary: TraceSummary = {
  run_id: "9b1d4f2e-77c3-4a2b-8f10-3c9e5a6b7d20",
  status: "failed",
  status_reason: "the provider could not carry the attempt",
  complete: false,
  skills: [{ name: "excel-deduplicate", decision: "activated" }],
  skills_total: 1,
  resources_read: 1,
  tool_calls: {
    total: 2,
    succeeded: 1,
    failed: 1,
    total_duration_ms: 3532,
    slowest_duration_ms: 3412,
    slowest_tool: "bash",
  },
  errors: [{ category: "provision", code: "provider_error", message: "no slot" }],
  errors_total: 1,
  summary_truncated: false,
  final_output: "Removed 17 duplicate rows.",
  usage: { model: "gpt-5-mini", input_tokens: 27042, output_tokens: 1180, cost_credits: null },
  steps: [
    { status: "queued", reason: "已收到這次試跑的請求" },
    { status: "failed", reason: "the provider could not carry the attempt" },
  ],
};

const advanced: TraceAdvanced = {
  run_id: summary.run_id,
  complete: false,
  next_after: 1,
  has_more: false,
  streams: [
    {
      attempt: 1,
      emitted_by: "sandbox",
      received: 2,
      highest_seq: 3,
      missing_count: 1,
      missing_seq: [2],
      late_events: 1,
    },
  ],
  events: [
    {
      event_id: "0f0a1e6c-1c9a-4f8e-9a2b-1d5a2c7b3e01",
      attempt: 1,
      seq: 1,
      occurred_at: "2026-08-16T09:12:04.002Z",
      emitted_by: "sandbox",
      type: "script_log",
      status: "error",
      late: true,
      masked_fields: ["/message"],
      payload: { stream: "stderr", message: "<img src=x onerror=alert(1)>", truncated: false },
    },
  ],
};

const OTHER_ARTIFACT_RUN = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function artifactDeletionFixture() {
  const writes: string[] = [];
  const reads: string[] = [];
  const deleted = new Set<string>();
  let finish!: (status: number | "network") => void;
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const path = new URL(String(input), "http://localhost").pathname;
    const runId = /\/runs\/([^/]+)/.exec(path)?.[1];
    if (init?.method === "DELETE") {
      writes.push(path);
      return new Promise<Response>((resolve, reject) => {
        finish = (status) => {
          if (status !== 403) deleted.add(runId!);
          if (status === "network") reject(new TypeError("connection lost after commit"));
          else
            resolve(
              status === 204
                ? new Response(null, { status })
                : new Response(JSON.stringify({ error: "request failed" }), { status }),
            );
        };
      });
    }
    if (path.endsWith("/artifacts")) {
      reads.push(runId!);
      return retryResponse({
        ...RUN_ARTIFACTS,
        artifacts: deleted.has(runId!)
          ? []
          : RUN_ARTIFACTS.artifacts.map((artifact) => ({
              ...artifact,
              artifact_id:
                runId === OTHER_ARTIFACT_RUN
                  ? "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
                  : artifact.artifact_id,
              file_name: runId === OTHER_ARTIFACT_RUN ? "second-run.txt" : artifact.file_name,
            })),
      });
    }
    if (path.endsWith("/trace")) return retryResponse({ ...summary, run_id: runId });
    if (path.endsWith("/evaluation") || path.endsWith("/suggestions"))
      return retryResponse({ error: "not found" }, 404);
    return retryResponse({ ...RUN_DETAIL, run_id: runId, status: summary.status });
  });
  return { writes, reads, finish: (status: number | "network") => finish(status) };
}

function artifactControl(label: string) {
  return Array.from(container.querySelectorAll<HTMLButtonElement>("#run-artifacts button")).find(
    (button) => button.textContent === label,
  )!;
}

async function askArtifactDeletion() {
  await render();
  await waitFor(() => Boolean(artifactControl("刪除")));
  await act(async () => artifactControl("刪除").click());
}

async function switchArtifactRun() {
  routeRunId = OTHER_ARTIFACT_RUN;
  await act(async () =>
    root.render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <RunTrace />
        </QueryClientProvider>
      </StrictMode>,
    ),
  );
  await waitFor(() =>
    Boolean(container.querySelector("#run-artifacts")?.textContent?.includes("second-run.txt")),
  );
}

test("artifact deletion names its file and reveals the completed logical removal", async () => {
  const fixture = artifactDeletionFixture();
  await askArtifactDeletion();
  const scope = container.querySelector(".confirm-scope")!;
  expect(scope.textContent).toContain("summary.md");
  expect(scope.textContent).toContain("其他產出保留");
  expect(fixture.writes).toEqual([]);
  expect(document.activeElement).toBe(artifactControl("確認刪除"));
  await act(async () => artifactControl("確認刪除").click());
  await waitFor(() => artifactControl("送出中…")?.disabled === true);
  await act(async () => fixture.finish(204));
  await waitFor(() =>
    Boolean(
      container
        .querySelector("#run-artifacts-result")
        ?.textContent?.includes("已刪除「summary.md」"),
    ),
  );
  const result = container.querySelector("#run-artifacts-result")!;
  expect(result.textContent).toContain("試跑紀錄與評估判定保留");
  expect(result.textContent).not.toContain("檔案不再存在");
  expect(document.activeElement).toBe(result);
  expect(container.querySelectorAll("#run-artifacts .download-item")).toHaveLength(0);
  expect(fixture.writes).toEqual([
    `/runs/${summary.run_id}/artifacts/${RUN_ARTIFACTS.artifacts[0].artifact_id}`,
  ]);
  expect(fixture.reads).toEqual([summary.run_id, summary.run_id]);
});

test("artifact deletion leaves a user's later focus in place", async () => {
  const fixture = artifactDeletionFixture();
  await askArtifactDeletion();
  await act(async () => artifactControl("確認刪除").click());
  await waitFor(() => artifactControl("送出中…")?.disabled === true);
  const other = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent === "進階模式",
  )!;
  await act(async () => other.focus());
  expect(document.activeElement).toBe(other);
  await act(async () => fixture.finish(204));
  await waitFor(() =>
    Boolean(container.querySelector("#run-artifacts-result")?.textContent?.includes("已刪除")),
  );
  expect(document.activeElement).toBe(other);
  expect(fixture.writes).toHaveLength(1);
});

test.each([503, "network"] as const)(
  "artifact deletion with an unconfirmed %s reply rereads without reporting failure or resending",
  async (status) => {
    const fixture = artifactDeletionFixture();
    await askArtifactDeletion();
    await act(async () => artifactControl("確認刪除").click());
    await act(async () => fixture.finish(status));
    await waitFor(() => container.querySelector('#run-artifacts-result [role="alert"]') !== null);
    const result = container.querySelector("#run-artifacts-result")!;
    expect(result.textContent).toContain("沒有收到可確認的刪除回應");
    expect(result.textContent).not.toContain("沒有刪成");
    expect(result.textContent).not.toContain("已刪除");
    expect(document.activeElement).toBe(result);
    expect(container.querySelectorAll("#run-artifacts .download-item")).toHaveLength(0);
    expect(fixture.reads).toEqual([summary.run_id, summary.run_id]);
    expect(fixture.writes).toHaveLength(1);
  },
);

test("asking again clears the previous artifact deletion failure without sending another request", async () => {
  const fixture = artifactDeletionFixture();
  await askArtifactDeletion();
  await act(async () => artifactControl("確認刪除").click());
  await act(async () => fixture.finish(403));
  await waitFor(() => container.textContent?.includes("沒有刪成") ?? false);
  await act(async () => artifactControl("取消").click());
  await act(async () => artifactControl("刪除").click());
  await waitFor(() => container.querySelector('#run-artifacts-result [role="alert"]') === null);
  expect(artifactControl("確認刪除")).toBe(document.activeElement);
  expect(container.textContent).not.toContain("沒有刪成");
  expect(fixture.writes).toHaveLength(1);
  expect(fixture.reads).toEqual([summary.run_id]);
});

test.each([204, 403])(
  "switching Runs clears the previous artifact deletion result after %s",
  async (status) => {
    const fixture = artifactDeletionFixture();
    await askArtifactDeletion();
    await act(async () => artifactControl("確認刪除").click());
    await act(async () => fixture.finish(status));
    await waitFor(
      () => container.textContent?.includes(status === 204 ? "已刪除" : "沒有刪成") ?? false,
    );
    await switchArtifactRun();
    const artifacts = container.querySelector("#run-artifacts")!;
    expect(artifacts.textContent).not.toContain("已刪除");
    expect(artifacts.textContent).not.toContain("沒有刪成");
    expect(artifactControl("刪除").disabled).toBe(false);
    expect(fixture.writes).toHaveLength(1);
    expect(fixture.reads.filter((id) => id === summary.run_id)).toHaveLength(
      status === 204 ? 2 : 1,
    );
  },
);

test.each([204, 403])(
  "switching Runs isolates an artifact deletion still waiting for %s",
  async (status) => {
    const fixture = artifactDeletionFixture();
    await askArtifactDeletion();
    await act(async () => artifactControl("確認刪除").click());
    try {
      await switchArtifactRun();
      expect(artifactControl("刪除").disabled).toBe(false);
    } finally {
      await act(async () => fixture.finish(status));
    }
    await waitFor(() => queryClient.isMutating() === 0);
    const artifacts = container.querySelector("#run-artifacts")!;
    expect(artifacts.textContent).toContain("second-run.txt");
    expect(artifacts.textContent).not.toContain("已刪除");
    expect(artifacts.textContent).not.toContain("沒有刪成");
    expect(fixture.writes).toHaveLength(1);
  },
);

test("switching Runs starts a fresh cancellation confirmation without submitting either Run", async () => {
  const fetch = vi.fn((input: string, _init?: RequestInit) => {
    const path = new URL(String(input), "http://localhost").pathname;
    if (path.endsWith("/artifacts")) return retryResponse({ artifacts: [] });
    if (path.endsWith("/evaluation") || path.endsWith("/suggestions"))
      return retryResponse({ error: "not found" }, 404);
    const id = /\/runs\/([^/]+)/.exec(path)?.[1];
    if (!id) return retryResponse({ error: "not found" }, 404);
    return path.endsWith("/trace")
      ? retryResponse({ ...summary, run_id: id, status: "running" })
      : retryResponse({ ...RUN_DETAIL, run_id: id, status: "running" });
  });
  vi.stubGlobal("fetch", fetch);
  await render();
  const control = (label: string) =>
    Array.from(container.querySelectorAll("button")).find((button) => button.textContent === label);
  await waitFor(() => Boolean(control("取消這次試跑")));
  await act(async () => control("取消這次試跑")!.click());
  expect(control("確認取消")).toBeDefined();
  routeRunId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  await act(async () =>
    root.render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <RunTrace />
        </QueryClientProvider>
      </StrictMode>,
    ),
  );
  await waitFor(
    () =>
      container.querySelector(".run-identity code")?.textContent === routeRunId &&
      container.querySelector(".run-source-context") !== null &&
      (container.textContent ?? "").includes("進行中：執行中"),
  );
  expect(control("取消這次試跑") ?? control("仍要送出取消要求")).toBeDefined();
  expect(control("確認取消")).toBeUndefined();
  expect(
    fetch.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === "POST"),
  ).toBe(false);
});

test("a running Run with a recorded cancellation asks the reader to wait instead of cancelling again", async () => {
  stubTrace({ ...summary, status: "running" }, advanced, {
    ...RUN_DETAIL,
    run_id: summary.run_id,
    status: "running",
    cancel_requested_at: "2026-08-17T09:00:00Z",
  });
  await render();
  await waitFor(
    () =>
      container.querySelector(".run-source-context") !== null &&
      (container.textContent ?? "").includes("進行中：執行中"),
  );
  expect(container.textContent).toContain("平台已收到取消要求");
  expect(document.activeElement).not.toBe(container.querySelector('[aria-label="取消試跑操作"]'));
  expect(
    Array.from(container.querySelectorAll("button")).some(
      (button) => button.textContent === "取消這次試跑",
    ),
  ).toBe(false);
});

function cancellationButton(label: string) {
  return Array.from(
    container.querySelectorAll<HTMLButtonElement>(".run-workspace-rail button"),
  ).find((button) => button.textContent === label);
}

function heldCancellation(status: number, recordBeforeTrace = false, traceFails = false) {
  stubTrace({ ...summary, status: "running" }, advanced);
  const server = globalThis.fetch;
  const writes: string[] = [];
  let releasePost!: () => void;
  let releaseTrace!: () => void;
  let responded = false;
  const post = new Promise<void>((resolve) => (releasePost = resolve));
  const trace = new Promise<void>((resolve) => (releaseTrace = resolve));
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/cancel") && init?.method === "POST") {
      writes.push(url);
      await post;
      responded = true;
      return retryResponse(
        status === 202 ? { run_id: summary.run_id } : { error: "internal error" },
        status,
      );
    }
    if (recordBeforeTrace && responded) {
      if (url.includes("/trace")) {
        await trace;
        if (traceFails) return retryResponse({ error: "trace unavailable" }, 503);
      }
      if (url.endsWith(`/runs/${summary.run_id}`))
        return retryResponse({
          ...RUN_DETAIL,
          run_id: summary.run_id,
          status: "running",
          cancel_requested_at: "2026-08-17T09:00:00Z",
        });
    }
    return server(input, init);
  });
  return {
    writes,
    releasePost,
    releaseTrace,
    async finish() {
      await act(async () => {
        releasePost();
        releaseTrace();
      });
      await waitFor(() => queryClient.isMutating() === 0);
    },
  };
}

async function submitHeldCancellation() {
  await render();
  await waitFor(() => Boolean(cancellationButton("取消這次試跑")));
  await act(async () => cancellationButton("取消這次試跑")!.click());
  await act(async () => cancellationButton("確認取消")!.click());
  await waitFor(() => cancellationButton("返回")?.disabled === true);
}

test("a pending cancellation explains that sending and state checks are still in progress", async () => {
  const fixture = heldCancellation(202);
  try {
    await submitHeldCancellation();
    await waitFor(() => fixture.writes.length === 1);
    expect(
      container.querySelector('[aria-label="取消試跑操作"] [role="status"]')?.textContent ?? "",
    ).toContain("正在送出取消要求並核對試跑狀態");
    expect(cancellationButton("處理取消要求中…")?.disabled).toBe(true);
    expect(cancellationButton("返回")?.disabled).toBe(true);
  } finally {
    await fixture.finish();
  }
});

for (const [status, message] of [
  [202, "已送出取消要求。"],
  [500, "取消結果尚未確認。"],
] as const) {
  test.each([false, true])(
    `a ${status} cancellation result respects focus moved: %s`,
    async (moved) => {
      const fixture = heldCancellation(status);
      try {
        await submitHeldCancellation();
        await waitFor(() => fixture.writes.length === 1);
        const other = container.querySelector<HTMLAnchorElement>('a[href="#run-artifacts"]')!;
        if (moved) await act(async () => other.focus());
        await fixture.finish();
        await waitFor(() => container.textContent?.includes(message) === true);
        const outcome = container.querySelector('[aria-label="取消試跑操作"]');
        expect(document.activeElement).toBe(moved ? other : outcome);
        expect(fixture.writes).toEqual([`/runs/${summary.run_id}/cancel`]);
      } finally {
        await fixture.finish();
      }
    },
  );
}

test.each([
  [202, false, "已送出取消要求。"],
  [500, true, "平台已記錄取消要求。"],
] as const)(
  "a recorded cancellation supplies focus before a held trace finishes: %i / failed read %s",
  async (status, traceFails, message) => {
    const fixture = heldCancellation(status, true, traceFails);
    try {
      await submitHeldCancellation();
      await waitFor(() => fixture.writes.length === 1);
      await act(async () => fixture.releasePost());
      await waitFor(() => container.textContent?.includes("平台已收到取消要求") === true);
      expect(queryClient.isMutating()).toBe(1);
      expect(document.activeElement).toBe(container.querySelector('[aria-label="取消試跑操作"]'));
      const other = container.querySelector<HTMLAnchorElement>('a[href="#run-artifacts"]')!;
      await act(async () => other.focus());
      await fixture.finish();
      await waitFor(
        () =>
          container.querySelector('[aria-label="取消試跑操作"]')?.textContent?.includes(message) ===
          true,
      );
      expect(container.querySelector('[aria-label="取消試跑操作"]')?.textContent).toContain(
        message,
      );
      expect(document.activeElement).toBe(other);
      expect(fixture.writes).toHaveLength(1);
    } finally {
      await fixture.finish();
    }
  },
);

test.each(["not-a-time", { unreadable: true }])(
  "an unreadable cancellation record %j stays uncertain until the detail is reread",
  async (cancel_requested_at) => {
    stubTrace({ ...summary, status: "running" }, advanced, { cancel_requested_at });
    const underlying = globalThis.fetch;
    let healthy = false;
    const fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
      healthy && String(input).endsWith(`/runs/${summary.run_id}`)
        ? retryResponse({ ...RUN_DETAIL, status: "running" })
        : underlying(input, init),
    );
    vi.stubGlobal("fetch", fetch);
    await render();
    await waitFor(
      () =>
        queryClient.getQueryState(queryKeys.runs.detail(summary.run_id))?.status === "error" &&
        (container.textContent ?? "").includes("進行中：執行中"),
    );

    const rail = container.querySelector(".run-workspace-rail")!;
    expect(rail.textContent).toContain("目前無法確認平台是否已記錄取消要求");
    expect(rail.textContent).not.toContain("平台已收到取消要求");
    expect(container.querySelector(".run-workspace-header [role=alert]")?.textContent).toContain(
      "無法讀取這次試跑",
    );
    expect(container.textContent).toContain("Removed 17 duplicate rows.");
    const stillCancel = Array.from(rail.querySelectorAll("button")).find(
      (button) => button.textContent === "仍要送出取消要求",
    );
    expect(stillCancel).toBeDefined();
    await act(async () => stillCancel!.click());
    expect(rail.textContent).toContain("確認取消");
    const back = Array.from(rail.querySelectorAll("button")).find(
      (button) => button.textContent === "返回",
    );
    await act(async () => back!.click());

    healthy = true;
    const retry = Array.from(
      container.querySelectorAll<HTMLButtonElement>(".run-workspace-header button"),
    ).find((button) => button.textContent === "再試一次");
    await act(async () => retry!.click());
    await waitFor(() => container.querySelector(".run-source-context") !== null);
    expect(rail.textContent).not.toContain("目前無法確認平台是否已記錄取消要求");
    expect(rail.textContent).toContain("取消這次試跑");
    expect(fetch.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  },
);

test("a cancellation record stays uncertain while an existing detail is being refreshed", async () => {
  stubTrace({ ...summary, status: "running" }, advanced);
  const underlying = globalThis.fetch;
  let hold = false;
  let release: (response: Response) => void = () => {};
  const response = new Promise<Response>((resolve) => {
    release = resolve;
  });
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
    hold && String(input).endsWith(`/runs/${summary.run_id}`) ? response : underlying(input, init),
  );
  await render();
  await waitFor(() => container.querySelector(".run-source-context") !== null);
  const rail = container.querySelector(".run-workspace-rail")!;
  await waitFor(() => (rail.textContent ?? "").includes("取消這次試跑"));
  expect(rail.textContent).not.toContain("目前無法確認平台是否已記錄取消要求");
  hold = true;
  try {
    await act(async () => {
      void queryClient.refetchQueries({ queryKey: queryKeys.runs.detail(summary.run_id) });
    });
    await waitFor(() => (rail.textContent ?? "").includes("目前無法確認平台是否已記錄取消要求"));
    expect(queryClient.getQueryState(queryKeys.runs.detail(summary.run_id))?.fetchStatus).toBe(
      "fetching",
    );
    expect(rail.textContent).toContain("目前無法確認平台是否已記錄取消要求");
    expect(rail.textContent).toContain("仍要送出取消要求");
  } finally {
    await act(async () => {
      release(new Response(JSON.stringify({ ...RUN_DETAIL, status: "running" })));
    });
  }
  await waitFor(() => (rail.textContent ?? "").includes("取消這次試跑"));
  expect(rail.textContent).not.toContain("目前無法確認平台是否已記錄取消要求");
});

test("the progress timeline preserves unfamiliar status identifiers as readable text", async () => {
  stubTrace(
    {
      ...summary,
      steps: [{ status: "future_state" }, { status: "constructor" }, { status: "__proto__" }],
    },
    advanced,
  );
  await render();
  await waitFor(
    () => container.querySelectorAll('ol[data-role="evidence"] > li > strong').length === 3,
  );
  expect(
    Array.from(container.querySelectorAll('ol[data-role="evidence"] > li > strong')).map(
      (element) => element.textContent,
    ),
  ).toEqual(["future_state", "constructor", "__proto__"]);
});

test("the general mode says the trace is incomplete and never shows an unreported cost as zero", async () => {
  stubTrace(summary, advanced);
  await render();

  const text = container.textContent ?? "";
  expect(text).toContain("部分事件未送達");
  expect(text).toContain("未測量");
  expect(text).not.toContain("0 點");
  expect(text).toContain("failed");
});

test("the general mode keeps provider wording behind a technical-details disclosure", async () => {
  stubTrace(summary, advanced);
  await render();

  expect(container.textContent).not.toContain("the provider could not carry the attempt");
  const details = Array.from(container.querySelectorAll("details")).find(
    (item) => item.querySelector("summary")?.textContent === "查看技術細節",
  );
  expect(details, "the raw run error has no technical-details disclosure").toBeTruthy();
  expect(details?.hasAttribute("open")).toBe(false);
  expect(details?.textContent).toContain("provision/provider_error");
  expect(details?.textContent).toContain("no slot");
  expect(details?.parentElement?.textContent).toContain("這次試跑留有錯誤紀錄");
});

test("a Run folds its identifier and keeps links to its exact source case and version", async () => {
  stubTrace(summary, advanced, {
    run_id: summary.run_id,
    skill_id: SKILL,
    skill_version_id: VERSION,
    test_case_snapshot_id: RUN_DETAIL.test_case_snapshot_id,
    test_case_id: TEST_CASE,
  });
  await render();
  await waitFor(
    () =>
      container.querySelector(".run-source-context") !== null ||
      container.querySelector(".run-workspace-header [role=alert]") !== null,
  );

  const text = container.textContent ?? "";
  expect(text).toContain(`試跑紀錄 ID：${summary.run_id}`);
  const identity = container.querySelector(".run-identity")?.closest("details");
  expect(identity?.open).toBe(false);
  expect(identity?.querySelector("summary")?.textContent).toBe("試跑識別碼");
  const source = container.querySelector('[aria-label="這次試跑的來源"]');
  const sourceLinks = Array.from(source?.querySelectorAll("a") ?? [], (link) => [
    link.textContent,
    link.getAttribute("href"),
  ]);
  expect(sourceLinks).toEqual([
    ["來源小工具", `/skills/${SKILL}`],
    ["來源 Version", `/skills/${SKILL}/versions/${VERSION}`],
    ["來源測試題", `/lab/test-cases/${TEST_CASE}?version=${VERSION}`],
  ]);
  const validation = Array.from(container.querySelectorAll("a")).find(
    (link) => link.textContent === "驗證",
  );
  expect(validation?.getAttribute("href")).toBe(`/lab/test-cases/${TEST_CASE}?version=${VERSION}`);
});

test("an unresolved source test case preserves the exact Skill and Version links without inventing a case", async () => {
  stubTrace(summary, advanced, { test_case_id: undefined });
  await render();
  await waitFor(
    () =>
      container.querySelector(".run-source-context") !== null ||
      container.querySelector(".run-workspace-header [role=alert]") !== null,
  );
  const links = Array.from(container.querySelectorAll(".run-source-context a"), (link) => [
    link.textContent,
    link.getAttribute("href"),
  ]);
  expect(links).toEqual([
    ["來源小工具", `/skills/${SKILL}`],
    ["來源 Version", `/skills/${SKILL}/versions/${VERSION}`],
  ]);
  expect(container.querySelector(".run-source-context")?.textContent).not.toContain("來源測試題");
  expect(container.querySelector(".run-workspace-header [role=alert]")).toBeNull();
});

test("the advanced mode names the missing sequence numbers and renders payloads inert", async () => {
  stubTrace(summary, advanced);
  await render();

  const advancedButton = Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent === "進階模式",
  );
  expect(advancedButton).toBeDefined();
  await act(async () => {
    advancedButton?.click();
  });
  await waitFor(() => container.querySelector("table") !== null);

  const text = container.textContent ?? "";
  expect(text).toContain("遲到");
  expect(container.querySelector("table")?.textContent).toContain("2");
  expect(container.querySelector("table caption")?.textContent).toBe("Trace 事件串流統計");
  expect(container.querySelector(".table-scroll-hint")?.textContent).toContain("左右捲動");
  expect(
    container.querySelector('.table-scroll[role="region"]')?.getAttribute("aria-label"),
  ).toContain("左右捲動");

  expect(container.querySelector("img")).toBeNull();
  expect(container.querySelector("pre")?.textContent).toContain("<img src=x onerror=alert(1)>");
});

test("the advanced mode says the raw cost in a payload is a floor, not the bill", async () => {
  stubTrace(summary, {
    ...advanced,
    events: [
      {
        ...advanced.events[0],
        type: "usage",
        status: undefined,
        masked_fields: [],
        payload: {
          scope: "run_total",
          model: "gpt-5-mini",
          input_tokens: 19746,
          output_tokens: 443,
          cost_usd: 0.02078535,
          cost_source: "gateway",
        },
      },
    ],
  });
  await render();

  const advancedButton = Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent === "進階模式",
  );
  await act(async () => {
    advancedButton?.click();
  });
  await waitFor(() => container.querySelector("pre") !== null);

  expect(container.querySelector("pre")?.textContent).toContain("0.02078535");
  const text = container.textContent ?? "";
  expect(text).toContain("下界");
  expect(text).toContain("per-key 實付");
});

function stubCachedRunRefreshes(
  generalValue: TraceSummary = summary,
  advancedValue: TraceAdvanced = advanced,
) {
  const reads: string[] = [];
  let refreshed = false;
  const response = (body: unknown) =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const url = String(input);
    reads.push(`${init?.method ?? "GET"} ${url}`);
    if (url.endsWith(`/runs/${summary.run_id}`))
      return response({ ...RUN_DETAIL, status: "running", run_id: summary.run_id });
    if (url.includes("/artifacts"))
      return response(
        refreshed
          ? {
              ...RUN_ARTIFACTS,
              artifacts: RUN_ARTIFACTS.artifacts.map((artifact) => ({
                ...artifact,
                file_name: "refreshed-artifact.md",
              })),
            }
          : RUN_ARTIFACTS,
      );
    if (url.includes("/evaluation") || url.includes("/suggestions"))
      return Promise.resolve(new Response(JSON.stringify({ error: "not found" }), { status: 404 }));
    if (url.includes("mode=advanced"))
      return response(
        refreshed
          ? {
              ...advancedValue,
              events: advancedValue.events.map((event) => ({
                ...event,
                payload: {
                  stream: "stderr",
                  message: "refreshed-advanced-event",
                  truncated: false,
                },
              })),
            }
          : advancedValue,
      );
    return response(
      refreshed
        ? { ...generalValue, status: "running", final_output: "refreshed-general-output" }
        : generalValue,
    );
  });
  return { reads, refresh: () => (refreshed = true) };
}

type RetryTarget = "run" | "general" | "advanced" | "artifacts";

function retryResponse(body: unknown, status = 200) {
  return Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  );
}

function isRetryTarget(target: RetryTarget, url: string) {
  switch (target) {
    case "run":
      return url.endsWith(`/runs/${summary.run_id}`);
    case "general":
      return url.endsWith(`/runs/${summary.run_id}/trace`);
    case "advanced":
      return url.includes("mode=advanced");
    case "artifacts":
      return url.endsWith(`/runs/${summary.run_id}/artifacts`);
  }
}

function retryTargetResponse(
  target: RetryTarget,
  recovered: boolean,
  initialRun: Record<string, unknown>,
  general: TraceSummary,
) {
  switch (target) {
    case "run":
      return retryResponse(
        recovered
          ? { ...initialRun, skill_id: "22222222-2222-2222-2222-222222222222" }
          : initialRun,
      );
    case "general":
      return retryResponse(
        recovered ? { ...general, final_output: "recovered-general-output" } : general,
      );
    case "advanced":
      return retryResponse(
        recovered
          ? {
              ...advanced,
              events: advanced.events.map((event) => ({
                ...event,
                payload: {
                  stream: "stderr",
                  message: "recovered-advanced-event",
                  truncated: false,
                },
              })),
            }
          : advanced,
      );
    case "artifacts":
      return retryResponse(
        recovered
          ? {
              ...RUN_ARTIFACTS,
              artifacts: RUN_ARTIFACTS.artifacts.map((artifact) => ({
                ...artifact,
                file_name: "recovered-artifact.md",
              })),
            }
          : RUN_ARTIFACTS,
      );
  }
}

function defaultRetryResponse(url: string, initialRun: Record<string, unknown>) {
  if (url.endsWith(`/runs/${summary.run_id}`)) return retryResponse(initialRun);
  if (url.endsWith(`/runs/${summary.run_id}/trace`)) return retryResponse(summary);
  if (url.includes("mode=advanced")) return retryResponse(advanced);
  if (url.includes("/artifacts")) return retryResponse(RUN_ARTIFACTS);
  if (url.includes("/evaluation") || url.includes("/suggestions"))
    return retryResponse({ error: "not found" }, 404);
  return retryResponse({ error: "unexpected path" }, 404);
}

function stubReadFailureRetry(target: RetryTarget) {
  const reads: string[] = [];
  let targetReads = 0;
  let recovered = false;
  let failNext = false;
  const general = target === "advanced" ? { ...summary, status: "running" } : summary;
  const initialRun = {
    ...RUN_DETAIL,
    run_id: summary.run_id,
    status: general.status,
    skill_id: "11111111-1111-1111-1111-111111111111",
  };
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method?.toUpperCase() ?? "GET";
    reads.push(`${method} ${url}`);
    if (!isRetryTarget(target, url)) return defaultRetryResponse(url, initialRun);
    targetReads += 1;
    if (failNext) {
      failNext = false;
      return retryResponse({ error: "temporary read failure" }, 503);
    }
    return retryTargetResponse(target, recovered, initialRun, general);
  });
  return {
    reads,
    recover: () => (recovered = true),
    failNext: () => (failNext = true),
    targetReads: () => targetReads,
  };
}

const runReadFailureCases = [
  {
    caller: "Run detail",
    target: "run" as const,
    key: queryKeys.runs.detail(summary.run_id),
    what: "這次試跑",
    wait: "等待連線以重新讀取這次試跑；恢復連線後會繼續讀取。",
    region: () => container,
    initialVisible: () =>
      container.querySelector(
        '.run-source-context a[href*="11111111-1111-1111-1111-111111111111"]',
      ) !== null,
    recoveredVisible: () =>
      container.querySelector(
        '.run-source-context a[href*="22222222-2222-2222-2222-222222222222"]',
      ) !== null,
  },
  {
    caller: "General trace",
    target: "general" as const,
    key: queryKeys.trace.page(summary.run_id, "general", 0),
    what: "執行紀錄",
    wait: "等待連線以重新讀取執行紀錄；恢復連線後會繼續讀取。",
    region: () => container.querySelector("#run-trace"),
    initialVisible: () =>
      container.querySelector("#run-trace")?.textContent?.includes("Removed 17 duplicate rows.") ===
      true,
    recoveredVisible: () =>
      container.querySelector("#run-trace")?.textContent?.includes("recovered-general-output") ===
      true,
  },
  {
    caller: "Advanced trace",
    target: "advanced" as const,
    key: queryKeys.trace.page(summary.run_id, "advanced", 0),
    what: "執行紀錄",
    wait: "等待連線以重新讀取執行紀錄；恢復連線後會繼續讀取。",
    region: () => container.querySelector("#run-trace"),
    initialVisible: () => container.querySelector("#run-trace ol.trace-events") !== null,
    recoveredVisible: () =>
      container.querySelector("#run-trace")?.textContent?.includes("recovered-advanced-event") ===
      true,
  },
  {
    caller: "Run artifacts",
    target: "artifacts" as const,
    key: queryKeys.runs.artifacts(summary.run_id),
    what: "產出清單",
    wait: "等待連線以重新讀取產出清單；恢復連線後會繼續讀取。",
    region: () => container.querySelector("#run-artifacts"),
    initialVisible: () =>
      container.querySelector("#run-artifacts")?.textContent?.includes("summary.md") === true,
    recoveredVisible: () =>
      container.querySelector("#run-artifacts")?.textContent?.includes("recovered-artifact.md") ===
      true,
  },
];

test.each(runReadFailureCases)(
  "$caller keeps its error and pauses retrying while offline",
  async (row) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const { reads, recover, failNext, targetReads } = stubReadFailureRetry(row.target);
    await render();
    if (row.target === "advanced") {
      const advancedButton = Array.from(container.querySelectorAll("button")).find(
        (button) => button.textContent === "進階模式",
      );
      await act(async () => advancedButton?.click());
      await waitFor(() => container.querySelector("table") !== null);
    }
    await waitFor(() => Boolean(row.initialVisible()));

    failNext();
    await act(async () => queryClient.refetchQueries({ queryKey: row.key }));
    await waitFor(
      () =>
        queryClient.getQueryState(row.key)?.status === "error" &&
        queryClient.getQueryState(row.key)?.fetchStatus === "idle",
    );
    expect(queryClient.getQueryState(row.key)?.data).toBeDefined();
    await waitFor(() => row.region()?.querySelector('[role="alert"]') !== null);
    expect(row.region()?.querySelector('[role="alert"]')).not.toBeNull();
    const retry = () =>
      Array.from(row.region()?.querySelectorAll("button") ?? []).find(
        (button) => button.textContent === "再試一次",
      ) as HTMLButtonElement | undefined;
    const pausedRetry = () =>
      Array.from(row.region()?.querySelectorAll("button") ?? []).find(
        (button) => button.textContent === "等待連線…",
      ) as HTMLButtonElement | undefined;
    expect(retry()).toBeDefined();
    const readsAfterError = targetReads();

    await act(async () => onlineManager.setOnline(false));
    await act(async () => retry()?.click());
    await waitFor(() => queryClient.getQueryState(row.key)?.fetchStatus === "paused");
    await waitFor(() => row.region()?.textContent?.includes(row.wait) === true);
    expect(row.region()?.querySelector('[role="alert"]')).not.toBeNull();
    expect(pausedRetry()?.disabled).toBe(true);
    expect(queryClient.getQueryState(row.key)?.data).toBeDefined();
    expect(targetReads()).toBe(readsAfterError);
    expect(reads.every((read) => read.startsWith("GET "))).toBe(true);

    recover();
    await act(async () => onlineManager.setOnline(true));
    await waitFor(() => Boolean(row.recoveredVisible()));
    await waitFor(() => queryClient.getQueryState(row.key)?.fetchStatus === "idle");
    expect(row.region()?.textContent).not.toContain(row.wait);
    expect(row.region()?.querySelector('[role="alert"]')).toBeNull();
    expect(targetReads()).toBeGreaterThan(readsAfterError);
    expect(reads.every((read) => read.startsWith("GET "))).toBe(true);
  },
);

test("a cached general trace stays visible while its refresh is paused", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const { reads, refresh } = stubCachedRunRefreshes();
  const key = queryKeys.trace.page(summary.run_id, "general", 0);
  queryClient.setQueryData(key, summary);
  queryClient.setQueryData(queryKeys.runs.detail(summary.run_id), {
    ...RUN_DETAIL,
    status: "failed",
    run_id: summary.run_id,
  });
  queryClient.setQueryData(queryKeys.runs.artifacts(summary.run_id), RUN_ARTIFACTS);
  await act(async () => onlineManager.setOnline(false));
  await render();
  await waitFor(() => queryClient.getQueryState(key)?.fetchStatus === "paused");
  await waitFor(() =>
    (container.textContent ?? "").includes("等待連線以更新執行紀錄；目前顯示上次取得的內容。"),
  );
  expect(container.textContent).toContain("Removed 17 duplicate rows.");
  expect(reads.filter((read) => read.includes(`/runs/${summary.run_id}/trace`))).toHaveLength(0);

  refresh();
  await act(async () => onlineManager.setOnline(true));
  await waitFor(() => (container.textContent ?? "").includes("refreshed-general-output"));
  expect(container.textContent).not.toContain("等待連線以更新執行紀錄；目前顯示上次取得的內容。");
  expect(
    reads.filter((read) => read.includes(`/runs/${summary.run_id}/trace`)).length,
  ).toBeGreaterThan(0);
  expect(reads.every((read) => read.startsWith("GET "))).toBe(true);
  await act(async () => onlineManager.setOnline(true));
});

test("a cached advanced trace stays visible while its refresh is paused", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  onlineManager.setOnline(true);
  const runningSummary = { ...summary, status: "running" };
  const { reads, refresh } = stubCachedRunRefreshes(runningSummary);
  await render();
  const advancedButton = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent === "進階模式",
  );
  await act(async () => advancedButton?.click());
  await waitFor(() => container.querySelector("table") !== null);

  const key = queryKeys.trace.page(summary.run_id, "advanced", 0);
  const readsBeforePause = reads.filter((read) => read.includes("mode=advanced")).length;
  expect(readsBeforePause).toBeGreaterThan(0);
  expect(container.textContent).toContain("<img src=x onerror=alert(1)>");
  await act(async () => onlineManager.setOnline(false));
  await act(async () => queryClient.refetchQueries({ queryKey: key }));
  await waitFor(() => queryClient.getQueryState(key)?.fetchStatus === "paused");
  await waitFor(() =>
    (container.textContent ?? "").includes("等待連線以更新原始事件；目前顯示上次取得的內容。"),
  );
  const refreshButton = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent === "等待連線…",
  );
  expect(refreshButton).toBeDefined();
  expect((refreshButton as HTMLButtonElement).disabled).toBe(true);
  expect(container.textContent).toContain("<img src=x onerror=alert(1)>");

  refresh();
  await act(async () => onlineManager.setOnline(true));
  await waitFor(() => (container.textContent ?? "").includes("refreshed-advanced-event"));
  expect(container.textContent).not.toContain("等待連線以更新原始事件；目前顯示上次取得的內容。");
  expect(reads.filter((read) => read.includes("mode=advanced")).length).toBeGreaterThan(
    readsBeforePause,
  );
  expect(reads.every((read) => read.startsWith("GET "))).toBe(true);
});

test("cached artifacts remain visible while their refresh is paused", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  onlineManager.setOnline(true);
  const { reads, refresh } = stubCachedRunRefreshes();
  await render();
  await waitFor(() => (container.textContent ?? "").includes("summary.md"));

  const key = queryKeys.runs.artifacts(summary.run_id);
  const readsBeforePause = reads.filter((read) => read.includes("/artifacts")).length;
  await act(async () => onlineManager.setOnline(false));
  await act(async () => queryClient.refetchQueries({ queryKey: key }));
  await waitFor(() => queryClient.getQueryState(key)?.fetchStatus === "paused");
  await waitFor(() =>
    (container.textContent ?? "").includes("等待連線以更新產出清單；目前顯示上次取得的內容。"),
  );
  expect(container.textContent).toContain("summary.md");
  expect(reads.filter((read) => read.includes("/artifacts"))).toHaveLength(readsBeforePause);

  refresh();
  await act(async () => onlineManager.setOnline(true));
  await waitFor(() => (container.textContent ?? "").includes("refreshed-artifact.md"));
  expect(container.textContent).not.toContain("等待連線以更新產出清單；目前顯示上次取得的內容。");
  expect(reads.filter((read) => read.includes("/artifacts")).length).toBeGreaterThan(
    readsBeforePause,
  );
  expect(reads.every((read) => read.startsWith("GET "))).toBe(true);
});

test("the advanced mode pages through the complete trace without retaining every payload", async () => {
  const requested: string[] = [];
  stubTrace(summary, (url) => {
    requested.push(url);
    if (url.includes("after=1")) {
      return {
        ...advanced,
        next_after: 2,
        has_more: false,
        events: [{ ...advanced.events[0], event_id: "page-two", seq: 2 }],
      };
    }
    return { ...advanced, has_more: true };
  });
  await render();

  const advancedButton = Array.from(container.querySelectorAll("button")).find(
    (button) => button.getAttribute("aria-pressed") === "false",
  );
  await act(async () => advancedButton?.click());
  await waitFor(() => container.querySelector('nav[aria-label="Trace event pages"]') !== null);

  const next = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent === "下一頁",
  );
  expect(next?.disabled).toBe(false);
  await act(async () => next?.click());
  await waitFor(
    () =>
      requested.some((url) => url.includes("after=1")) &&
      (container.querySelector("ol")?.textContent?.includes("#2") ?? false),
  );
  expect(container.querySelector("ol")?.textContent ?? "").toContain("#2");

  const beforeRefresh = requested.filter((url) => url.includes("after=1")).length;
  const refresh = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent === "重新整理 Trace",
  );
  await act(async () => refresh?.click());
  await waitFor(() => requested.filter((url) => url.includes("after=1")).length > beforeRefresh);
});

test("§2.12: a run in flight says which step, that it ends by itself, and that you may leave", async () => {
  stubTrace({ ...summary, status: "running", last_event_at: "2026-08-22T10:04:00Z" }, advanced);
  await render();

  const text = container.textContent ?? "";
  expect(text).toContain("進行中：執行中");
  expect(text).toContain("會自己跑到結束");
  expect(text).toContain("可以關掉這一頁");
  expect(text).toContain("目前已記錄");
  expect(container.querySelector('time[datetime="2026-08-22T10:04:00Z"]')).not.toBeNull();
  expect(text).toMatch(/（\d+ (秒|分鐘|小時|天|週|個月|年)前）|（剛剛）/);
});

test("§2.12: no events yet is a named state, never 0 秒前 and never a blank", async () => {
  stubTrace({ ...summary, status: "provisioning", last_event_at: undefined }, advanced);
  await render();

  const text = container.textContent ?? "";
  expect(text).toContain("｜尚無事件時間，暫時無法判斷近期進度。");
  expect(text).not.toContain("0 秒前");
});

test("§2.12: a running run with no event time states that recent progress is unknown", async () => {
  const running: TraceSummary = { ...summary, status: "running" };
  delete running.last_event_at;
  stubTrace(running, advanced);
  await render();

  const text = container.textContent ?? "";
  expect(text).toContain("進行中：執行中");
  expect(text).toContain("｜尚無事件時間，暫時無法判斷近期進度。");
  expect(text).not.toContain("環境仍在準備");
  expect(text).not.toContain("不是紀錄遺失");
});

test("InFlight announces stage and count updates without announcing its timestamp or guidance", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const queued: TraceSummary = {
    ...summary,
    status: "queued",
    last_event_at: "2026-08-22T10:04:00Z",
    tool_calls: { ...summary.tool_calls, total: 0 },
    skills_total: 0,
    errors_total: 0,
  };
  const renderFlight = async (value: TraceSummary) => {
    await act(async () => {
      root = createRoot(container);
      root.render(<InFlight summary={value} />);
    });
  };

  await renderFlight(queued);
  await act(async () => {
    await new Promise((resolve) => window.setTimeout(resolve, 0));
  });

  const stage = container.querySelector('p[role="status"]');
  const count = container.querySelector('span[role="status"]');
  const time = container.querySelector('time[datetime="2026-08-22T10:04:00Z"]');
  expect(stage?.textContent).toBe(
    "進行中：排隊中——這次試跑會自己跑到結束，不需要你回來按任何東西。",
  );
  expect(count?.textContent).toBe("目前已記錄 0 件事（工具呼叫、小工具載入與錯誤合計）");
  expect(time).not.toBeNull();
  expect(
    time?.closest('[role="status"], [aria-live="polite"], [aria-live="assertive"]'),
  ).toBeNull();
  expect(
    container.querySelector(".in-flight-explanation")?.closest('[role="status"], [aria-live]'),
  ).toBeNull();
  expect(container.querySelector("[data-role=teaching]")?.textContent).toContain("API");

  const running: TraceSummary = {
    ...queued,
    status: "running",
    tool_calls: { ...queued.tool_calls, total: 1 },
  };
  await act(async () => root.render(<InFlight summary={running} />));
  expect(stage?.textContent).toBe(
    "進行中：執行中——這次試跑會自己跑到結束，不需要你回來按任何東西。",
  );
  expect(count?.textContent).toBe("目前已記錄 1 件事（工具呼叫、小工具載入與錯誤合計）");
  expect(
    time?.closest('[role="status"], [aria-live="polite"], [aria-live="assertive"]'),
  ).toBeNull();

  const withoutTime: TraceSummary = { ...running };
  delete withoutTime.last_event_at;
  await act(async () => root.render(<InFlight summary={withoutTime} />));
  expect(container.querySelector("p.note")?.textContent).toContain(
    "｜尚無事件時間，暫時無法判斷近期進度。",
  );
  expect(
    Array.from(container.querySelectorAll('[role="status"]')).every(
      (node) => !node.textContent?.includes("尚無事件時間"),
    ),
  ).toBe(true);
  expect(container.querySelector("[data-role=teaching]")?.textContent).toContain("API");
});

test("設計 §2.13：產出清單上每一列都一樣的那兩句，整份清單只講一次", async () => {
  const artifact = (id: string, name: string) => ({
    artifact_id: id,
    file_name: name,
    content_type: "text/csv",
    size_bytes: 2048,
    content_hash: `sha256:${id}`,
    created_at: "2026-08-17T00:03:00Z",
    purged: false,
  });
  const json = (body: unknown, status = 200) =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      }),
    );
  vi.stubGlobal("fetch", (input: string) => {
    const url = String(input);
    if (url.includes("/artifacts"))
      return json({
        artifacts: [
          artifact("a1", "one.csv"),
          artifact("a2", "two.csv"),
          artifact("a3", "three.csv"),
        ],
      });
    if (url.includes("/evaluation") || url.includes("/suggestions"))
      return json({ error: "not found" }, 404);
    return json(summary);
  });
  await render();
  await waitFor(() => (container.textContent ?? "").includes("three.csv"));

  const text = container.textContent ?? "";
  const times = (needle: string) => text.split(needle).length - 1;
  expect(times("控制平面不打開它")).toBe(1);
  expect(times("這不表示它會永久保留")).toBe(1);
  expect(times("保存期限：尚未定值")).toBe(3);
});

test("設計 §2.13：進行中留下事實與強制者，推導與指路句不再平鋪", async () => {
  stubTrace({ ...summary, status: "running", last_event_at: "2026-08-22T10:04:00Z" }, advanced);
  await render();

  const text = container.textContent ?? "";
  expect(text).toContain("可以關掉這一頁（平台在跑，不是你的瀏覽器）");
  expect(text).not.toContain("不經過瀏覽器");
  expect(text).not.toContain("要提前停止");
  expect(text).toContain("進行中：執行中");
  expect(text).toContain("會自己跑到結束");
  expect(text).toContain("目前已記錄");
  expect(container.querySelector('time[datetime="2026-08-22T10:04:00Z"]')).not.toBeNull();
});

test("§2.13：進行中的 Tip 只有一個，預設收合，推導不與那句事實同一個節點", async () => {
  stubTrace({ ...summary, status: "running", last_event_at: "2026-08-22T10:04:00Z" }, advanced);
  await render();

  const tips = container.querySelectorAll("[data-tip]");
  expect(tips.length).toBe(1);

  const trigger = tips[0].querySelector("button.tip-trigger");
  expect(trigger?.textContent).toBe("為什麼可以關掉這一頁");

  const content = tips[0].querySelector("p.tip-content");
  expect(content?.hasAttribute("hidden")).toBe(true);
  expect(content?.getAttribute("data-role")).toBe("teaching");

  const factSentence = container.querySelector(".in-flight-explanation");
  expect(factSentence?.textContent).toContain(
    "可以關掉這一頁（平台在跑，不是你的瀏覽器）；回到這個網址就會看到當下的進度。",
  );
  expect(factSentence?.closest("[data-tip]")).toBeNull();
  expect(container.querySelector("p p")).toBeNull();
  expect(content?.parentElement?.closest("p, span")).toBeNull();
});

test("§2.12: the banner is gone once the run is terminal", async () => {
  stubTrace(summary, advanced);
  await render();

  expect(container.textContent ?? "").not.toContain("會自己跑到結束");
});

test("設計 §3 第 4 條：失敗的試跑紀錄在自己的頁面上要說出失敗類別，不能比清單頁說得少", async () => {
  stubTrace(summary, advanced, {
    run_id: summary.run_id,
    skill_id: SKILL,
    skill_version_id: VERSION,
    test_case_snapshot_id: RUN_DETAIL.test_case_snapshot_id,
    failure_class: {
      value: "capability_mismatch",
      label: "沒有能跑這個請求的環境",
      note: "在任何東西被執行之前就被拒絕了——沒有一個已設定的 Provider 能承接這個請求。這不是崩潰,沙箱從來沒有被建立。",
    },
  });
  await render();
  await waitFor(() => (container.textContent ?? "").includes("沒有能跑這個請求的環境"));

  expect(container.textContent).toContain("沒有能跑這個請求的環境");
  expect(container.textContent).toContain("在任何東西被執行之前就被拒絕了");
  expect(container.textContent).not.toContain("失敗類別：未記錄");
});

test("設計 §3 第 4 條：結束的試跑在自己的頁面上說出平台寫下的原因，和清單頁一樣", async () => {
  const reason = "排隊等空的沙箱超過時間上限，這次試跑沒有開始，也沒有扣點。";
  stubTrace({ ...summary, status: "timed_out", status_reason: reason }, advanced);
  await render();

  expect(container.textContent).toContain(reason);
});

test("取消試跑只有最後確認使用破壞性語意", async () => {
  stubTrace({ ...summary, status: "running" }, advanced);
  await render();

  const ask = Array.from(container.querySelectorAll("button")).find((button) =>
    ["取消這次試跑", "仍要送出取消要求"].includes(button.textContent ?? ""),
  );
  expect(ask?.classList.contains("destructive"), "第一段入口不該先畫成最終破壞動作").toBe(false);
  await act(async () => ask?.click());

  const confirm = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent === "確認取消",
  );
  expect(confirm?.classList.contains("destructive"), "最後確認沒有標出取消的後果").toBe(true);
});

test("R4: the advanced Trace opens on the page its address names, and paging writes it back", async () => {
  const requested: string[] = [];
  setSearch({ events: "1" });
  stubTrace(summary, (url) => {
    requested.push(url);
    return { ...advanced, has_more: true, next_after: 2 };
  });
  await render();

  await waitFor(() => container.querySelector('nav[aria-label="Trace event pages"]') !== null);
  expect(
    Array.from(container.querySelectorAll("button"))
      .find((button) => button.textContent === "進階模式")
      ?.getAttribute("aria-pressed"),
  ).toBe("true");

  const pager = () =>
    container.querySelector('nav[aria-label="Trace event pages"]')?.textContent ?? "";
  expect(requested.some((url) => url.includes("after=1"))).toBe(true);
  expect(pager()).toContain("第 2 頁");

  const next = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent === "下一頁",
  );
  await act(async () => next?.click());
  expect(search.events).toBe("1,2");
  await waitFor(() => container.querySelector('nav[aria-label="Trace event pages"]') !== null);

  const previous = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent === "上一頁",
  );
  await act(async () => previous?.click());
  expect(search.events).toBe("1");
});

test("04 丙-145: a run that fails to load says so on its own page, and 失敗類別 does not claim 未記錄", async () => {
  vi.stubGlobal("fetch", (input: string) => {
    const url = String(input);
    if (/\/runs\/[^/?]+$/.test(url.split("?")[0])) {
      return Promise.resolve(
        new Response(JSON.stringify({ error: "boom" }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    if (url.includes("/artifacts")) {
      return Promise.resolve(
        new Response(JSON.stringify({ artifacts: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    if (url.includes("/evaluation") || url.includes("/suggestions")) {
      return Promise.resolve(
        new Response(JSON.stringify({ error: "not found" }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    return Promise.resolve(
      new Response(JSON.stringify(summary), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
  });
  await render();
  await waitFor(() => (container.textContent ?? "").includes("無法讀取這次試跑"));

  const text = container.textContent ?? "";
  expect(text).toContain("無法讀取這次試跑");
  expect(text).not.toContain("未記錄");
});

test("04 丙-145: a run read that needs login says so, on its own page", async () => {
  vi.stubGlobal("fetch", (input: string) => {
    const url = String(input);
    if (/\/runs\/[^/?]+$/.test(url.split("?")[0])) {
      return Promise.resolve(
        new Response(JSON.stringify({ error: "not authenticated" }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    if (url.includes("/artifacts")) {
      return Promise.resolve(
        new Response(JSON.stringify({ artifacts: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    if (url.includes("/evaluation") || url.includes("/suggestions")) {
      return Promise.resolve(
        new Response(JSON.stringify({ error: "not found" }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    return Promise.resolve(
      new Response(JSON.stringify(summary), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
  });
  await render();
  await waitFor(() => (container.textContent ?? "").includes("需要登入"));

  expect(container.textContent ?? "").toContain("需要登入");
});

test("04 丙-145: cleanup_status renders on the run's own page", async () => {
  stubTrace(summary, advanced, {
    run_id: summary.run_id,
    skill_id: SKILL,
    skill_version_id: VERSION,
    test_case_snapshot_id: RUN_DETAIL.test_case_snapshot_id,
    cleanup_status: {
      value: "failed",
      label: "清理失敗",
      note: "沙箱清理失敗，可能仍佔用資源。",
    },
  });
  await render();

  expect(container.textContent ?? "").toContain("清理失敗");
});

test.each([
  { value: "cleaned", label: "已清理", className: "badge badge-positive" },
  { value: "constructor", label: "constructor", className: "badge badge-unverified" },
  { value: "toString", label: "toString", className: "badge badge-unverified" },
  { value: "__proto__", label: "__proto__", className: "badge badge-unverified" },
])(
  "Run detail keeps cleanup $value readable with its expected badge",
  async ({ value, label, className }) => {
    const note =
      value === "cleaned"
        ? "沙箱與其資源已回收。"
        : "這個平台版本沒有這個清理狀態的說明,值照原樣顯示,不猜測它的意思。";
    stubTrace(summary, advanced, {
      cleanup_status: { value, label, note },
    });
    await render();
    await waitFor(() => container.querySelector(".run-source-context") !== null);

    const badge = Array.from(container.querySelectorAll(".badge-row span")).find(
      (element) => element.textContent?.trim() === `清理狀態：${label}`,
    );
    expect(badge?.className).toBe(className);
    expect(badge?.parentElement?.textContent).toContain(note);
  },
);

test.each([
  "cleanup_status",
  "failure_class",
  "skill_id",
  "skill_version_id",
  "test_case_snapshot_id",
  "test_case_id",
])("an incomplete %s in Run detail leaves Trace readable and recovers on retry", async (field) => {
  stubTrace(summary, advanced, {
    failure_class: {
      value: "provider_error",
      label: "Provider 錯誤",
      note: "執行沙箱的那一側沒能承載這次嘗試。這不是 Skill 的問題,也是唯一一類平台會自己重試的失敗。",
    },
  });
  const underlying = globalThis.fetch;
  let healthy = false;
  let detailReads = 0;
  vi.stubGlobal("fetch", (input: string) => {
    if (String(input).endsWith(`/runs/${summary.run_id}`)) {
      detailReads++;
      if (!healthy)
        return retryResponse({
          ...RUN_DETAIL,
          status: summary.status,
          [field]: field.endsWith("_id") ? "not-a-uuid" : { value: "cleaned", label: "已清理" },
        });
    }
    return underlying(input);
  });
  await render();
  await waitFor(() => (container.textContent ?? "").includes("Removed 17 duplicate rows."));
  await pollUntil(
    () => queryClient.getQueryState(queryKeys.runs.detail(summary.run_id))?.fetchStatus === "idle",
    () => container.textContent,
    DEFAULT_WAIT_MS,
    { flushBeforeFirstCheck: true },
  );
  expect(queryClient.getQueryState(queryKeys.runs.detail(summary.run_id))?.status).toBe("error");

  const header = container.querySelector(".run-workspace-header")!;
  expect(header.querySelector('[role="alert"]')?.textContent ?? "").toContain("無法讀取這次試跑");
  expect(container.querySelector(".run-source-context")).toBeNull();
  expect(container.textContent).not.toContain("失敗類別：未記錄");
  expect(container.textContent).not.toContain("清理狀態：");
  const retry = Array.from(header.querySelectorAll("button")).find(
    (button) => button.textContent === "再試一次",
  );
  expect(retry).toBeDefined();
  await waitFor(
    () => queryClient.getQueryState(queryKeys.runs.detail(summary.run_id))?.fetchStatus === "idle",
  );
  const beforeRetry = detailReads;
  healthy = true;
  await act(async () => retry!.click());
  await waitFor(() => container.querySelector(".run-source-context") !== null);

  expect(detailReads).toBe(beforeRetry + 1);
  expect(header.querySelector('[role="alert"]')).toBeNull();
  expect(container.textContent).toContain("清理狀態：清理失敗");
  expect(container.textContent).toContain("Provider 錯誤");
  expect(document.activeElement?.id).toBe("run-heading");
});

test("丙-115 general mode writes progress in this app's own words without provider reasons", async () => {
  stubTrace(summary, advanced);
  await render();
  const steps = Array.from(container.querySelectorAll("ol li")).map((li) => li.textContent ?? "");

  expect(steps).toEqual(["排隊中", "執行失敗"]);
  expect(steps.join("")).not.toContain("queued");
  expect(steps.join("")).not.toContain("failed:");
  expect(steps.join("")).not.toContain("the provider could not carry the attempt");
});

async function openAdvancedAndCountPolls(status: string, hidden = false) {
  let advancedFetches = 0;
  stubTrace({ ...summary, status }, (url) => {
    if (url.includes("mode=advanced")) advancedFetches += 1;
    return advanced;
  });
  await render();
  const advancedButton = Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent === "進階模式",
  );
  await act(async () => {
    advancedButton?.click();
  });
  await waitFor(() => container.querySelector("table") !== null);
  if (hidden) focusManager.setFocused(false);
  const before = advancedFetches;
  for (let tick = 0; tick < 3; tick += 1) {
    await act(async () => {
      vi.advanceTimersByTime(3100);
    });
    await waitFor(() => true);
  }
  return advancedFetches - before;
}

test("the advanced trace keeps polling a run that is still going", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  try {
    expect(await openAdvancedAndCountPolls("running")).toBeGreaterThan(0);
  } finally {
    vi.useRealTimers();
  }
});

test("the advanced trace stops polling once the run has ended", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  try {
    expect(await openAdvancedAndCountPolls("succeeded")).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

test("the advanced trace reads once more when the run ends so its closing events show", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  try {
    const general = { ...summary, status: "running" };
    const advancedReadsAfterEnd: string[] = [];
    stubTrace(general, (url) => {
      if (url.includes("mode=advanced") && general.status === "succeeded")
        advancedReadsAfterEnd.push(url);
      return advanced;
    });
    await render();
    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    await act(async () => {
      Array.from(container.querySelectorAll("button"))
        .find((b) => b.textContent === "進階模式")
        ?.click();
    });
    await waitFor(() => container.querySelector("table") !== null);
    general.status = "succeeded";
    for (let tick = 0; tick < 3; tick += 1) {
      await act(async () => {
        vi.advanceTimersByTime(1600);
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 30));
      });
    }
    expect(advancedReadsAfterEnd).toHaveLength(1);
  } finally {
    vi.useRealTimers();
  }
});

test("no trace polling happens while the tab is hidden", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  try {
    expect(await openAdvancedAndCountPolls("running", true)).toBe(0);
  } finally {
    focusManager.setFocused(undefined);
    vi.useRealTimers();
  }
});

async function countGeneralPollsAnswering(status: number) {
  let generalFetches = 0;
  vi.stubGlobal("fetch", (input: string) => {
    const url = String(input);
    const general = url.includes("/trace") && !url.includes("mode=advanced");
    if (general) generalFetches += 1;
    return Promise.resolve(
      new Response(JSON.stringify({ error: general ? "trace unavailable" : "not found" }), {
        status: general ? status : 404,
        headers: { "Content-Type": "application/json" },
      }),
    );
  });
  await render();
  await waitFor(() => generalFetches > 0);
  const before = generalFetches;
  for (let tick = 0; tick < 3; tick += 1) {
    await act(async () => {
      vi.advanceTimersByTime(3100);
    });
    await waitFor(() => true);
  }
  return generalFetches - before;
}

test.each([403, 404])(
  "the general trace stops asking once the server answers %i",
  async (status) => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      expect(await countGeneralPollsAnswering(status)).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  },
);

test.each([
  { status: 500, why: "a server error that may pass" },
  { status: 401, why: "a sign-out the person can undo in another tab" },
])("the general trace keeps asking through $why", async ({ status }) => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  try {
    expect(await countGeneralPollsAnswering(status)).toBeGreaterThan(0);
  } finally {
    vi.useRealTimers();
  }
});

test.each([
  { status: 404, retry: false, back: true },
  { status: 403, retry: true, back: false },
  { status: 503, retry: true, back: false },
])(
  "a run read answering $status offers retry: $retry, a way back: $back",
  async ({ status, retry, back }) => {
    vi.stubGlobal("fetch", () =>
      Promise.resolve(
        new Response(JSON.stringify({ error: "找不到這個 Run" }), {
          status,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    await render();
    await waitFor(() => (container.textContent ?? "").includes("這次試跑"));

    const buttons = Array.from(container.querySelectorAll("button"), (b) => b.textContent);
    expect(buttons.includes("再試一次")).toBe(retry);
    expect(container.querySelector('[role="alert"] a[href="/workspace/runs"]') !== null).toBe(back);
  },
);

test("a run that was read once keeps its workspace when a reread answers 404", async () => {
  let gone = false;
  stubTrace(summary, advanced);
  const traceOnly = globalThis.fetch;
  vi.stubGlobal("fetch", (input: string) => {
    if (/\/runs\/[^/?]+$/.test(String(input).split("?")[0]))
      return Promise.resolve(
        new Response(
          JSON.stringify(
            gone
              ? { error: "找不到這個 Run" }
              : { ...RUN_DETAIL, run_id: RUN_ID, status: summary.status },
          ),
          {
            status: gone ? 404 : 200,
            headers: { "Content-Type": "application/json" },
          },
        ),
      );
    return traceOnly(input);
  });
  await render();
  await waitFor(
    () => queryClient.getQueryState(queryKeys.runs.detail(RUN_ID))?.fetchStatus === "idle",
  );
  expect(queryClient.getQueryState(queryKeys.runs.detail(RUN_ID))?.status).toBe("success");
  await waitFor(() => container.querySelector("#run-trace") !== null);

  gone = true;
  await act(async () => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.runs.detail(RUN_ID) });
  });
  await waitFor(() => container.querySelector(".run-workspace-header [role=alert]") !== null);
  expect(container.querySelector(".run-workspace-header [role=alert]")?.textContent).toContain(
    "暫時無法讀取這次試跑",
  );
  expect(queryClient.getQueryState(queryKeys.runs.detail(RUN_ID))?.error).toMatchObject({
    status: 404,
  });
  expect(queryClient.getQueryData(queryKeys.runs.detail(RUN_ID))).toMatchObject({ run_id: RUN_ID });
  expect(container.querySelector("#run-trace")).not.toBeNull();
  expect(container.querySelector('[role="alert"] a[href="/workspace/runs"]')).toBeNull();
});

test("returning to the general view does not ask for the trace again", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  try {
    let generalFetches = 0;
    stubTrace({ ...summary, status: "running" }, () => advanced);
    const counted = globalThis.fetch;
    vi.stubGlobal("fetch", (input: string) => {
      const url = String(input);
      if (url.includes("/trace") && !url.includes("mode=advanced")) generalFetches += 1;
      return counted(input);
    });
    await render();
    const button = (label: string) =>
      Array.from(container.querySelectorAll("button")).find((b) => b.textContent === label);
    await act(async () => button("進階模式")?.click());
    await waitFor(() => container.querySelector("table") !== null);
    const before = generalFetches;
    await act(async () => button("一般模式")?.click());
    await waitFor(() => true);
    expect(generalFetches - before).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

const RUN_ID = summary.run_id;
const NEXT_RUN_ID = "5c2f8e10-0b7a-4d63-9a41-7e3d2b1c9f44";
const asking: TraceSummary = {
  ...summary,
  status: "succeeded",
  questions: [
    { question: "要處理哪個工作表？", why: "不同工作表欄位不同", options: ["Sheet1", "Sheet2"] },
    { question: "重複列要保留哪一筆？", why: "決定去重的方向" },
  ],
};

test.each([
  { name: "confirmed", status: 201, body: { run_id: NEXT_RUN_ID }, invalidate: true },
  { name: "server error", status: 503, body: { error: "service unavailable" }, invalidate: true },
  { name: "incomplete receipt", status: 201, body: {}, invalidate: true },
  {
    name: "refused",
    status: 422,
    body: { error: "這段對話已經到回答輪數的上限。" },
    invalidate: false,
  },
])(
  "a $name continuation invalidates only the affected read models",
  async ({ status, body, invalidate }) => {
    stubTrace(asking, advanced);
    stubContinuation({ status, body });
    const affected = [queryKeys.runs.list(), queryKeys.activity, queryKeys.credits];
    const unrelated = queryKeys.trace.page("other-run", "general", 0);
    for (const key of [...affected, unrelated]) queryClient.setQueryData(key, { retained: true });
    await render();
    await fill(`#answer-${RUN_ID}-0`, "Sheet2");
    await fill(`#answer-${RUN_ID}-1`, "最新");
    await act(async () => submitButton()!.click());
    await waitFor(
      () => navigations.length > 0 || container.querySelector('[role="alert"]') !== null,
    );
    for (const key of affected)
      expect(queryClient.getQueryState(key)?.isInvalidated, JSON.stringify(key)).toBe(invalidate);
    expect(queryClient.getQueryState(unrelated)?.isInvalidated).toBe(false);
  },
);

function stubContinuation(reply: { status: number; body: unknown }, runId = RUN_ID) {
  const posts: { url: string; body: unknown }[] = [];
  const underlying = globalThis.fetch;
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    if (init?.method === "POST" && String(input).endsWith(`/runs/${runId}/continuations`)) {
      posts.push({ url: String(input), body: JSON.parse(String(init.body)) });
      return Promise.resolve(
        new Response(JSON.stringify(reply.body), {
          status: reply.status,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    return underlying(input);
  });
  return posts;
}

async function fill(selector: string, value: string) {
  const el = container.querySelector<HTMLTextAreaElement>(selector)!;
  expect(el, `no element matches ${selector}`).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const submitButton = () =>
  Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent === "送出回答並繼續試跑",
  );

async function chooseOption(label: string) {
  const radio = Array.from(
    container.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
  ).find((r) => r.parentElement?.textContent?.trim() === label)!;
  expect(radio, `no option reads ${label}`).toBeDefined();
  await act(async () => radio.click());
}

test("a run that ended by asking shows each question with its reason and choices", async () => {
  stubTrace(asking, advanced);
  await render();

  expect(container.querySelector("h3#answer-questions-" + RUN_ID)?.textContent).toBe(
    "這次試跑需要你回答",
  );
  const legends = Array.from(container.querySelectorAll("legend"), (l) => l.textContent);
  expect(legends).toEqual(["要處理哪個工作表？", "重複列要保留哪一筆？"]);
  const form = container.querySelector("form")!;
  expect(form.textContent).toContain("不同工作表欄位不同");
  expect(form.textContent).toContain("決定去重的方向");
  expect(
    Array.from(container.querySelectorAll('input[type="radio"]'), (r) =>
      r.parentElement?.textContent?.trim(),
    ),
  ).toEqual(["Sheet1", "Sheet2"]);
  expect(container.querySelectorAll("textarea")).toHaveLength(2);
});

test.each([
  { name: "uppercase address", address: RUN_ID.toUpperCase(), response: RUN_ID },
  { name: "uppercase response", address: RUN_ID, response: RUN_ID.toUpperCase() },
])("an $name keeps questions answerable for the same Run", async ({ address, response }) => {
  routeRunId = address;
  stubTrace(
    { ...asking, run_id: response },
    advanced,
    askingRunDetail({ answered: false, rounds_left: 2 }),
  );
  const posts = stubContinuation({ status: 201, body: { run_id: NEXT_RUN_ID } }, address);
  await render();

  const section = container.querySelector(`[aria-labelledby="answer-questions-${address}"]`);
  expect(section?.querySelector("h3")?.textContent).toBe("這次試跑需要你回答");
  await waitFor(() => (section?.textContent ?? "").includes("這段對話還能再回答 2 輪。"));
  expect(section?.textContent).toContain("這段對話還能再回答 2 輪。");
  await chooseOption("Sheet2");
  await fill(`#answer-${address}-1`, "保留最新的一筆");
  await act(async () => submitButton()!.click());
  await waitFor(() => navigations.length === 1);

  expect(posts).toEqual([
    { url: `/runs/${address}/continuations`, body: { answers: ["Sheet2", "保留最新的一筆"] } },
  ]);
  expect(navigations).toEqual([{ to: "/runs/$runId", params: { runId: NEXT_RUN_ID } }]);
});

test("a run without questions, or with an empty list, shows no answer form", async () => {
  for (const questions of [undefined, []]) {
    stubTrace({ ...summary, status: "succeeded", questions }, advanced);
    await render();
    expect(container.querySelector("form"), JSON.stringify(questions)).toBeNull();
    expect(container.textContent).not.toContain("這次試跑需要你回答");
    await act(async () => root.unmount());
    queryClient.clear();
    container.replaceChildren();
  }
});

const askingRunDetail = (continuation?: unknown, status = "succeeded") => ({
  ...RUN_DETAIL,
  run_id: RUN_ID,
  status,
  skill_id: SKILL,
  skill_version_id: VERSION,
  test_case_snapshot_id: RUN_DETAIL.test_case_snapshot_id,
  ...(continuation === undefined ? {} : { continuation }),
});

const answerSection = () =>
  container.querySelector(`[aria-labelledby="answer-questions-${RUN_ID}"]`);

test.each([
  { name: "an unreadable Run", status: 503, body: { error: "service unavailable" } },
  {
    name: "a malformed continuation",
    status: 200,
    body: askingRunDetail({ answered: false, rounds_left: -1 }),
  },
])(
  "answers survive $name and resume only after both reads are confirmed",
  async ({ status, body }) => {
    stubTrace(asking, advanced, askingRunDetail({ answered: false, rounds_left: 2 }));
    const underlying = globalThis.fetch;
    let healthy = false;
    let detailReads = 0;
    let traceReads = 0;
    vi.stubGlobal("fetch", (input: string) => {
      if (String(input).endsWith(`/runs/${RUN_ID}`)) {
        detailReads++;
        if (!healthy) return retryResponse(body, status);
      }
      if (String(input).endsWith(`/runs/${RUN_ID}/trace`)) traceReads++;
      return underlying(input);
    });
    const posts = stubContinuation({ status: 201, body: { run_id: NEXT_RUN_ID } });
    await render();
    await waitFor(
      () => queryClient.getQueryState(queryKeys.runs.detail(RUN_ID))?.fetchStatus === "idle",
    );
    await chooseOption("Sheet2");
    await fill(`#answer-${RUN_ID}-1`, "保留最新的一筆");
    const original = answerSection();
    expect(submitButton()?.disabled).toBe(true);
    expect(original?.textContent).toContain("問題或回答狀態尚未確認");
    await act(async () =>
      original!
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    expect(posts).toEqual([]);

    const retry = Array.from(original!.querySelectorAll("button")).find(
      (button) => button.textContent === "重新確認是否可繼續",
    );
    expect(retry?.disabled).toBe(false);
    const before = { detail: detailReads, trace: traceReads };
    healthy = true;
    await act(async () => retry!.click());
    await waitFor(
      () =>
        queryClient.getQueryState(queryKeys.runs.detail(RUN_ID))?.fetchStatus === "idle" &&
        queryClient.getQueryState(queryKeys.trace.page(RUN_ID, "general", 0))?.fetchStatus ===
          "idle",
    );
    expect(detailReads).toBe(before.detail + 1);
    expect(traceReads).toBe(before.trace + 1);
    await waitFor(() => Boolean(submitButton() && !submitButton()!.disabled));
    expect(answerSection()).toBe(original);
    expect(container.querySelector<HTMLTextAreaElement>(`#answer-${RUN_ID}-0`)?.value).toBe(
      "Sheet2",
    );
    expect(container.querySelector<HTMLTextAreaElement>(`#answer-${RUN_ID}-1`)?.value).toBe(
      "保留最新的一筆",
    );
    expect(original?.textContent).toContain("這段對話還能再回答 2 輪。");
    expect(document.activeElement?.id).toBe(`answer-questions-${RUN_ID}`);
    await act(async () => submitButton()!.click());
    await waitFor(() => navigations.length === 1);
    expect(posts).toEqual([
      { url: `/runs/${RUN_ID}/continuations`, body: { answers: ["Sheet2", "保留最新的一筆"] } },
    ]);
    expect(navigations).toEqual([{ to: "/runs/$runId", params: { runId: NEXT_RUN_ID } }]);
  },
);

test("answers wait for pending Run detail and respect its eventual answered result", async () => {
  stubTrace(asking, advanced);
  const underlying = globalThis.fetch;
  let complete!: (response: Response) => void;
  const detail = new Promise<Response>((resolve) => {
    complete = resolve;
  });
  vi.stubGlobal("fetch", (input: string) =>
    String(input).endsWith(`/runs/${RUN_ID}`) ? detail : underlying(input),
  );
  const posts = stubContinuation({ status: 201, body: { run_id: NEXT_RUN_ID } });
  const finish = () =>
    complete(
      new Response(JSON.stringify(askingRunDetail({ answered: true, rounds_left: 2 })), {
        headers: { "Content-Type": "application/json" },
      }),
    );
  try {
    await render();
    await chooseOption("Sheet2");
    await fill(`#answer-${RUN_ID}-1`, "保留最新的一筆");
    expect(submitButton()?.disabled).toBe(true);
    const retry = Array.from(answerSection()!.querySelectorAll("button")).find(
      (button) => button.textContent === "等待確認完成…",
    );
    expect(retry?.disabled).toBe(true);
    await act(async () => finish());
    await waitFor(() => (answerSection()?.textContent ?? "").includes("這些問題已經回答過"));
    expect(answerSection()?.querySelector("form")).toBeNull();
    expect(posts).toEqual([]);
  } finally {
    await act(async () => finish());
  }
});

test("a pending detail reread keeps the answer draft without claiming its cached remaining rounds", async () => {
  stubTrace(asking, advanced, askingRunDetail({ answered: false, rounds_left: 2 }));
  const underlying = globalThis.fetch;
  let holding = false;
  let complete!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    complete = resolve;
  });
  vi.stubGlobal("fetch", (input: string) =>
    holding && String(input).endsWith(`/runs/${RUN_ID}`) ? pending : underlying(input),
  );
  const posts = stubContinuation({ status: 201, body: { run_id: NEXT_RUN_ID } });
  const finish = () =>
    complete(
      new Response(JSON.stringify(askingRunDetail({ answered: false, rounds_left: 2 })), {
        headers: { "Content-Type": "application/json" },
      }),
    );
  try {
    await render();
    await fill(`#answer-${RUN_ID}-0`, "Sheet2");
    await fill(`#answer-${RUN_ID}-1`, "保留最新的一筆");
    await waitFor(() => Boolean(submitButton() && !submitButton()!.disabled));
    const original = answerSection();
    expect(original?.textContent).toContain("這段對話還能再回答 2 輪。");
    holding = true;
    await act(async () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.runs.detail(RUN_ID) });
    });
    await pollUntil(
      () => queryClient.getQueryState(queryKeys.runs.detail(RUN_ID))?.fetchStatus === "fetching",
      () => container.textContent,
      DEFAULT_WAIT_MS,
      { flushBeforeFirstCheck: true },
    );
    expect(submitButton()?.disabled).toBe(true);
    expect(answerSection()).toBe(original);
    expect(original?.textContent).not.toContain("這段對話還能再回答 2 輪。");
    const retry = Array.from(original!.querySelectorAll("button")).find(
      (button) => button.textContent === "等待確認完成…",
    );
    expect(retry?.disabled).toBe(true);
    await act(async () => finish());
    await waitFor(() => Boolean(submitButton() && !submitButton()!.disabled));
    expect(answerSection()).toBe(original);
    expect(original?.textContent).toContain("這段對話還能再回答 2 輪。");
    expect(container.querySelector<HTMLTextAreaElement>(`#answer-${RUN_ID}-0`)?.value).toBe(
      "Sheet2",
    );
    expect(container.querySelector<HTMLTextAreaElement>(`#answer-${RUN_ID}-1`)?.value).toBe(
      "保留最新的一筆",
    );
    expect(posts).toEqual([]);
  } finally {
    await act(async () => finish());
  }
});

test.each([
  {
    name: "an uncertain server reply",
    status: 503,
    body: { error: "service unavailable" },
    room: { answered: true, rounds_left: 1 },
    note: "這些問題已經回答過",
    hasHistory: true,
  },
  {
    name: "an unreadable receipt",
    status: 201,
    body: {},
    room: { answered: true, rounds_left: 1 },
    note: "這些問題已經回答過",
    hasHistory: true,
  },
  {
    name: "an already answered refusal",
    status: 409,
    body: { error: "這次試跑的問題已經回答過了，請到接續的那次試跑查看。" },
    room: { answered: true, rounds_left: 1 },
    note: "這些問題已經回答過",
    hasHistory: true,
  },
  {
    name: "a round limit refusal",
    status: 422,
    body: {
      error: "這段對話回答的輪數已經到上限，請把需要的資訊補進 Test Case 的 Prompt 再重新試跑。",
    },
    room: { answered: false, rounds_left: 0 },
    note: "這段對話的回答輪數已經用完",
    hasHistory: false,
  },
])(
  "a continuation with $name rechecks its Run before offering another answer",
  async ({ status, body, room, note, hasHistory }) => {
    stubTrace(asking, advanced);
    const underlying = globalThis.fetch;
    const posts: unknown[] = [];
    let submitted = false;
    let detailReads = 0;
    vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith(`/runs/${RUN_ID}/continuations`) && init?.method === "POST") {
        posts.push(JSON.parse(String(init.body)));
        submitted = true;
        return retryResponse(body, status);
      }
      if (url.endsWith(`/runs/${RUN_ID}`)) {
        detailReads++;
        return retryResponse(
          askingRunDetail(submitted ? room : { answered: false, rounds_left: 2 }),
        );
      }
      return underlying(input, init);
    });
    const other = queryKeys.runs.detail("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
    queryClient.setQueryData(other, { untouched: true });
    await render();
    await fill(`#answer-${RUN_ID}-0`, "Sheet2");
    await fill(`#answer-${RUN_ID}-1`, "保留最新的一筆");
    await waitFor(() => Boolean(submitButton() && !submitButton()!.disabled));
    const before = detailReads;
    await act(async () => submitButton()!.click());
    await waitFor(
      () =>
        container.querySelector('[aria-label="回答送出結果"]') !== null ||
        (answerSection()?.textContent ?? "").includes(note),
    );
    expect(detailReads).toBe(before + 1);
    await waitFor(() => (answerSection()?.textContent ?? "").includes(note));
    expect(answerSection()?.querySelector("form")).toBeNull();
    expect(Boolean(answerSection()?.querySelector('a[href="/workspace/runs"]'))).toBe(hasHistory);
    expect(posts).toEqual([{ answers: ["Sheet2", "保留最新的一筆"] }]);
    expect(navigations).toEqual([]);
    expect(queryClient.getQueryState(other)?.isInvalidated).toBe(false);
  },
);

test("trace detail changes retain one answer form and its draft", async () => {
  stubTrace(asking, advanced);
  const posts = stubContinuation({ status: 201, body: { run_id: NEXT_RUN_ID } });
  await render();
  await chooseOption("Sheet2");
  await fill(`#answer-${RUN_ID}-1`, "保留最新的一筆");
  const original = answerSection();

  for (const label of ["進階模式", "一般模式", "進階模式", "一般模式"]) {
    const control = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === label,
    );
    expect(control).toBeDefined();
    await act(async () => control!.click());
    expect(control!.getAttribute("aria-pressed")).toBe("true");
    expect(
      container.querySelectorAll(`[aria-labelledby="answer-questions-${RUN_ID}"]`),
    ).toHaveLength(1);
    expect(answerSection()).toBe(original);
    expect(container.querySelectorAll(`#answer-${RUN_ID}-0`)).toHaveLength(1);
    expect(container.querySelectorAll(`#answer-${RUN_ID}-1`)).toHaveLength(1);
    expect(container.querySelector<HTMLTextAreaElement>(`#answer-${RUN_ID}-0`)!.value).toBe(
      "Sheet2",
    );
    expect(container.querySelector<HTMLTextAreaElement>(`#answer-${RUN_ID}-1`)!.value).toBe(
      "保留最新的一筆",
    );
  }

  expect(posts).toEqual([]);
  expect(navigations).toEqual([]);
});

test.each([
  [
    "rounds left",
    { answered: false, rounds_left: 2 },
    "送出回答會開始一次新的試跑，和一般試跑一樣計入試跑次數並扣 Credit。這段對話還能再回答 2 輪。",
  ],
  [
    "the last round",
    { answered: false, rounds_left: 1 },
    "送出回答會開始一次新的試跑，和一般試跑一樣計入試跑次數並扣 Credit。這段對話還能再回答 1 輪。",
  ],
  [
    "no room reported",
    undefined,
    "送出回答會開始一次新的試跑，和一般試跑一樣計入試跑次數並扣 Credit。",
  ],
])("before any answer is written the form says what answering costs: %s", async (_, room, note) => {
  stubTrace(asking, advanced, askingRunDetail(room));
  await render();
  await waitFor(() => (answerSection()?.textContent ?? "").includes("計入試跑次數"));
  if (room) await waitFor(() => (answerSection()?.textContent ?? "").includes(note));

  expect(answerSection()?.querySelector("p.note")?.textContent).toBe(note);
  expect(submitButton()).toBeDefined();
  expect(container.querySelectorAll("textarea")).toHaveLength(2);
});

test.each([
  [
    "the round limit is reached",
    { answered: false, rounds_left: 0 },
    "這段對話的回答輪數已經用完，不能再回答。還需要補充的資訊，請寫進測試題後重新試跑。",
  ],
  [
    "the questions were already answered",
    { answered: true, rounds_left: 2 },
    "這些問題已經回答過，接續的試跑已經開始；同一組問題不能再回答一次。",
  ],
])("no answer can be written when %s", async (_, room, note) => {
  stubTrace(asking, advanced, askingRunDetail(room));
  await render();
  await waitFor(() => (answerSection()?.textContent ?? "").includes(note));

  expect(answerSection()?.querySelector("p.note")?.textContent).toContain(note);
  expect(answerSection()?.querySelector("form")).toBeNull();
  expect(container.querySelectorAll("textarea")).toHaveLength(0);
  expect(submitButton()).toBeUndefined();
});

test("a run that finishes while its page is open reads its detail again to learn whether it can be answered", async () => {
  const detailReads: string[] = [];
  let finished = false;
  vi.stubGlobal("fetch", (input: string) => {
    const url = String(input);
    const reply = (body: unknown) =>
      Promise.resolve(
        new Response(JSON.stringify(body), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    if (url.endsWith(`/runs/${RUN_ID}`)) {
      detailReads.push(finished ? "succeeded" : "running");
      return reply(
        finished
          ? askingRunDetail({ answered: false, rounds_left: 0 })
          : askingRunDetail(undefined, "running"),
      );
    }
    if (url.includes("/artifacts")) return reply({ artifacts: [] });
    if (url.includes("/evaluation") || url.includes("/suggestions"))
      return Promise.resolve(new Response(JSON.stringify({ error: "not found" }), { status: 404 }));
    if (url.includes("mode=advanced")) return reply(advanced);
    return reply(finished ? asking : { ...summary, status: "running" });
  });
  await render();
  await waitFor(() => detailReads.length > 0);

  finished = true;
  await act(async () => {
    await queryClient.refetchQueries({ queryKey: queryKeys.trace.run(RUN_ID) });
  });
  await waitFor(() => detailReads.includes("succeeded"));
  await waitFor(() => (answerSection()?.textContent ?? "").includes("回答輪數已經用完"));

  expect(answerSection()?.querySelector("form")).toBeNull();
});

test("submitting sends a picked option and a typed answer in question order, then opens the new run", async () => {
  stubTrace(asking, advanced);
  const posts = stubContinuation({ status: 201, body: { run_id: NEXT_RUN_ID } });
  await render();

  await chooseOption("Sheet2");
  await fill(`#answer-${RUN_ID}-1`, "  保留最新的一筆  ");
  await act(async () => submitButton()!.click());
  await waitFor(() => navigations.length > 0);

  expect(posts).toEqual([
    {
      url: `/runs/${RUN_ID}/continuations`,
      body: { answers: ["Sheet2", "保留最新的一筆"] },
    },
  ]);
  expect(navigations).toEqual([{ to: "/runs/$runId", params: { runId: NEXT_RUN_ID } }]);
});

test("free text replaces a picked option for the same question", async () => {
  stubTrace(asking, advanced);
  const posts = stubContinuation({ status: 201, body: { run_id: NEXT_RUN_ID } });
  await render();

  await chooseOption("Sheet1");
  await fill(`#answer-${RUN_ID}-0`, "Sheet3");
  await fill(`#answer-${RUN_ID}-1`, "第一筆");
  await act(async () => submitButton()!.click());
  await waitFor(() => navigations.length > 0);

  expect((posts[0].body as { answers: string[] }).answers).toEqual(["Sheet3", "第一筆"]);
});

test("the submit button waits for every question and says so, and sends nothing while blocked", async () => {
  stubTrace(asking, advanced);
  const posts = stubContinuation({ status: 201, body: { run_id: NEXT_RUN_ID } });
  await render();
  await waitFor(() => (container.textContent ?? "").includes("要等每一題都回答"));

  expect(submitButton()!.disabled).toBe(true);
  expect(container.textContent).toContain("要等每一題都回答");
  await fill(`#answer-${RUN_ID}-0`, "Sheet1");
  await fill(`#answer-${RUN_ID}-1`, "   ");
  expect(submitButton()!.disabled).toBe(true);
  await act(async () => {
    container
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(posts).toEqual([]);
  expect(navigations).toEqual([]);
  await fill(`#answer-${RUN_ID}-1`, "x");
  expect(submitButton()!.disabled).toBe(false);
});

test("an answer is accepted at 2000 characters and refused at 2001, counting characters not bytes or UTF-16 units", async () => {
  stubTrace(asking, advanced);
  await render();
  await fill(`#answer-${RUN_ID}-1`, "ok");

  for (const [label, text, blocked] of [
    ["2000 cjk = 6000 bytes", "字".repeat(2000), false],
    ["2001 cjk", "字".repeat(2001), true],
    ["2000 emoji = 4000 UTF-16 units", "🙂".repeat(2000), false],
    ["2001 emoji", "🙂".repeat(2001), true],
  ] as const) {
    await fill(`#answer-${RUN_ID}-0`, text);
    expect(submitButton()!.disabled, label).toBe(blocked);
    expect(container.textContent?.includes("每個回答最多 2000 個字"), label).toBe(blocked);
  }
});

test.each([
  [409, "這一輪的問題已經回答過了。"],
  [422, "這段對話已經到回答輪數的上限。"],
])(
  "a %i from the server is shown as its own sentence and does not navigate",
  async (status, message) => {
    stubTrace(asking, advanced);
    stubContinuation({ status, body: { error: message } });
    await render();

    await fill(`#answer-${RUN_ID}-0`, "Sheet1");
    await fill(`#answer-${RUN_ID}-1`, "第一筆");
    await act(async () => submitButton()!.click());
    await waitFor(
      () => container.querySelector('[role="alert"]')?.textContent?.includes(message) === true,
    );
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(`回答未被接受。${message}`);

    expect(navigations).toEqual([]);
    expect(container.querySelector("form")).not.toBeNull();
  },
);

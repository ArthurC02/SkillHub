import { StrictMode, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClientProvider, focusManager } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { queryClient } from "../../core/api/queryClient";
import { queryKeys } from "../../core/api/queryKeys";
import { RunTrace } from "./trace/RunTrace.page";
import type { TraceAdvanced, TraceSummary } from "./trace.service";
import { DEFAULT_WAIT_MS, pollUntil } from "../../testing/poll";

let container: HTMLDivElement;
let root: Root;
const scrollIntoView = HTMLElement.prototype.scrollIntoView;

beforeEach(() => {
  HTMLElement.prototype.scrollIntoView = vi.fn();
  queryClient.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container.remove();
  vi.unstubAllGlobals();
  if (scrollIntoView) HTMLElement.prototype.scrollIntoView = scrollIntoView;
  else delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
});

const navigations: { to?: string; params?: unknown }[] = [];
const searchListeners = new Set<() => void>();
let search: Record<string, string | undefined> = {};

function setSearch(next: Record<string, string | undefined>) {
  search = next;
  for (const listener of searchListeners) listener();
}

vi.mock("@tanstack/react-router", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useParams: () => ({ runId: "9b1d4f2e-77c3-4a2b-8f10-3c9e5a6b7d20" }),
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
    if (run && /\/runs\/[^/?]+$/.test(url.split("?")[0])) {
      return Promise.resolve(
        new Response(JSON.stringify(run), {
          status: 200,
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
    skill_id: "skill-1",
    skill_version_id: "version-2",
    test_case_snapshot_id: "snapshot-3",
    test_case_id: "case-4",
  });
  await render();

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
    ["來源小工具", "/skills/skill-1"],
    ["來源 Version", "/skills/skill-1/versions/version-2"],
    ["來源測試題", "/lab/test-cases/case-4?version=version-2"],
  ]);
  const validation = Array.from(container.querySelectorAll("a")).find(
    (link) => link.textContent === "驗證",
  );
  expect(validation?.getAttribute("href")).toBe("/lab/test-cases/case-4?version=version-2");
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
  expect(text).toContain("還沒有任何事件送達");
  expect(text).not.toContain("0 秒前");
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

  const flatSentence = Array.from(container.querySelectorAll("p")).find((p) =>
    (p.textContent ?? "").includes("可以關掉這一頁"),
  );
  expect(flatSentence?.closest("[data-tip]")).toBeNull();
});

test("§2.12: the banner is gone once the run is terminal", async () => {
  stubTrace(summary, advanced);
  await render();

  expect(container.textContent ?? "").not.toContain("會自己跑到結束");
});

test("設計 §3 第 4 條：失敗的試跑紀錄在自己的頁面上要說出失敗類別，不能比清單頁說得少", async () => {
  stubTrace(summary, advanced, {
    run_id: summary.run_id,
    skill_id: "s-1",
    skill_version_id: "v-1",
    test_case_snapshot_id: "snap-1",
    failure_class: {
      value: "capability_mismatch",
      label: "能力不符",
      note: "平台在跑之前就拒絕了這次試跑，不是小工具執行到一半失敗。",
    },
  });
  await render();
  await waitFor(() => (container.textContent ?? "").includes("能力不符"));

  expect(container.textContent).toContain("能力不符");
  expect(container.textContent).toContain("平台在跑之前就拒絕了這次試跑");
  expect(container.textContent).not.toContain("失敗類別：未記錄");
});

test("設計 §3 第 4 條：結束的試跑在自己的頁面上說出平台寫下的原因，和清單頁一樣", async () => {
  const reason = "排隊等空的沙箱超過時間上限，這次試跑沒有開始，也沒有扣點。";
  stubTrace({ ...summary, status: "timed_out", status_reason: reason }, advanced);
  await render();

  expect(container.textContent).toContain(reason);
});

test("a running run the server has recorded a cancel for shows it is stopping, with no cancel button", async () => {
  stubTrace({ ...summary, status: "running" }, advanced, {
    run_id: summary.run_id,
    skill_id: "skill-1",
    skill_version_id: "version-2",
    test_case_snapshot_id: "snapshot-3",
    cancel_requested_at: "2026-11-08T01:00:00Z",
  });
  await render();
  await waitFor(() => (container.textContent ?? "").includes("已要求取消，等待停止。"));

  const buttons = Array.from(container.querySelectorAll("button"), (b) => b.textContent);
  expect(buttons).not.toContain("取消這次試跑");
});

test("取消試跑只有最後確認使用破壞性語意", async () => {
  stubTrace({ ...summary, status: "running" }, advanced);
  await render();

  const ask = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent === "取消這次試跑",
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
    skill_id: "s-1",
    skill_version_id: "v-1",
    test_case_snapshot_id: "snap-1",
    cleanup_status: {
      value: "failed",
      label: "清理失敗",
      note: "沙箱清理失敗，可能仍佔用資源。",
    },
  });
  await render();

  expect(container.textContent ?? "").toContain("清理失敗");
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
    let endServed = false;
    const general = {
      ...summary,
      status: "running",
      toJSON() {
        if (this.status === "succeeded") setTimeout(() => (endServed = true));
        return { ...this, toJSON: undefined };
      },
    };
    const advancedReadsAfterEnd: string[] = [];
    stubTrace(general, (url) => {
      if (url.includes("mode=advanced") && endServed) advancedReadsAfterEnd.push(url);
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
    for (let tick = 0; tick < 40; tick += 1) {
      await act(async () => {
        vi.advanceTimersByTime(100);
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
      });
    }
    expect(advancedReadsAfterEnd).toHaveLength(1);
  } finally {
    vi.useRealTimers();
  }
});

test("a final output the runtime cut says so above the kept part", async () => {
  stubTrace({ ...summary, final_output_truncated: true }, advanced);
  await render();
  await waitFor(() => (container.textContent ?? "").includes("Removed 17 duplicate rows."));
  expect(container.textContent).toContain(
    "最終輸出超過長度上限，只保留了前段；被截掉的部分不列入評估。",
  );
});

test("a final output kept whole carries no cut notice", async () => {
  stubTrace({ ...summary, final_output_truncated: false }, advanced);
  await render();
  await waitFor(() => (container.textContent ?? "").includes("Removed 17 duplicate rows."));
  expect(container.textContent).not.toContain("最終輸出超過長度上限");
});

test("a failed run without a final output shows what its workload left behind", async () => {
  stubTrace(
    { ...summary, final_output: undefined, workload_output: "npm ERR! missing script: start" },
    advanced,
  );
  await render();
  await waitFor(() => (container.textContent ?? "").includes("npm ERR! missing script: start"));
  expect(container.textContent).toContain("沒有最終輸出；以下是工作負載結束前留下的輸出。");
  expect(container.textContent).not.toContain("尚無最終輸出。");
});

test("the artifact list waits while the run is in flight and reads once it ends", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  try {
    const general = { ...summary, status: "running" };
    stubTrace(general, advanced);
    const traceFetch = globalThis.fetch;
    let artifactReads = 0;
    vi.stubGlobal("fetch", (input: string) => {
      if (!String(input).includes("/artifacts")) return traceFetch(input);
      if (general.status === "succeeded") artifactReads += 1;
      return Promise.resolve(
        new Response(
          JSON.stringify({
            artifacts: [
              {
                artifact_id: "a1",
                file_name: "report.csv",
                content_type: "text/csv",
                size_bytes: 2048,
                content_hash: "sha256:a1",
                created_at: "2026-08-17T00:03:00Z",
                purged: false,
              },
            ],
            truncated: false,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    });
    await render();
    await waitFor(() => (container.textContent ?? "").includes("試跑結束後才會收集產出。"));
    expect(container.textContent).not.toContain("這次試跑沒有留下任何檔案產出。");
    expect(container.textContent).not.toContain("report.csv");

    general.status = "succeeded";
    for (let tick = 0; tick < 3 && artifactReads === 0; tick += 1) {
      await act(async () => {
        vi.advanceTimersByTime(1600);
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 30));
      });
    }
    await waitFor(() => (container.textContent ?? "").includes("report.csv"));
    expect(container.textContent).not.toContain("試跑結束後才會收集產出。");
    expect(artifactReads).toBe(1);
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
        new Response(JSON.stringify(gone ? { error: "找不到這個 Run" } : { run_id: RUN_ID }), {
          status: gone ? 404 : 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    return traceOnly(input);
  });
  await render();
  await waitFor(() => container.querySelector("#run-trace") !== null);

  gone = true;
  await act(async () => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.runs.detail(RUN_ID) });
  });
  await waitFor(() => (container.textContent ?? "").includes("暫時無法讀取這次試跑"));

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

function stubContinuation(reply: { status: number; body: unknown }) {
  const posts: { url: string; body: unknown }[] = [];
  const underlying = globalThis.fetch;
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    if (init?.method === "POST" && String(input).endsWith(`/runs/${RUN_ID}/continuations`)) {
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
  run_id: RUN_ID,
  status,
  skill_id: "skill-1",
  skill_version_id: "version-2",
  test_case_snapshot_id: "snapshot-3",
  ...(continuation === undefined ? {} : { continuation }),
});

const answerSection = () =>
  container.querySelector(`[aria-labelledby="answer-questions-${RUN_ID}"]`);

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
  [
    "a malformed room",
    { answered: false, rounds_left: -1 },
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

  expect(answerSection()?.querySelector("p.note")?.textContent).toBe(note);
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

import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, test, vi } from "vitest";
import { RUN, OTHER_RUN, SKILL, VERSION } from "../../testing/fixtures/platform";
import { queryKeys } from "../../core/api/queryKeys";
import { useRun, type Run } from "./runs.service";

const source = {
  run_id: RUN,
  status: "failed",
  skill_id: SKILL,
  skill_version_id: VERSION,
  test_case_snapshot_id: "44444444-4444-4444-4444-444444444444",
  provider: "unassigned",
  cleanup_status: { value: "cleaned", label: "已清理", note: "沙箱與其資源已回收。" },
  created_at: "2026-08-16T00:00:00Z",
} satisfies Run;

function RunReader() {
  const run = useRun(RUN);
  return <span>{run.error ? "unreadable" : run.data ? "loaded" : "pending"}</span>;
}

for (const { name, body, readable } of [
  { name: "own Run without an optional draft", body: source, readable: true },
  {
    name: "case-equivalent Run identity",
    body: { ...source, run_id: RUN.toUpperCase() },
    readable: true,
  },
  {
    name: "uppercase source identities with a resolved draft",
    body: {
      ...source,
      skill_id: "AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE",
      skill_version_id: "BBBBBBBB-CCCC-4DDD-8EEE-FFFFFFFFFFFF",
      test_case_snapshot_id: "CCCCCCCC-DDDD-4EEE-8FFF-AAAAAAAAAAAA",
      test_case_id: "DDDDDDDD-EEEE-4FFF-8AAA-BBBBBBBBBBBB",
    },
    readable: true,
  },
  ...[
    "queued",
    "provisioning",
    "preparing",
    "running",
    "evaluating",
    "succeeded",
    "cancelled",
    "timed_out",
  ].map((status) => ({
    name: `wire facts with ${status} status`,
    body: { ...source, status },
    readable: true,
  })),
  {
    name: "wire facts with full timeline and attempt metadata",
    body: {
      ...source,
      skill_withheld: true,
      status_reason: "執行沙箱的那一側沒能承載這次嘗試。",
      cancel_requested_at: "2026-08-16T00:01:00+00:00",
      started_at: "2026-08-16T00:00:01.123Z",
      finished_at: "2026-08-16T00:02:00Z",
      transitions: [
        { to_status: "queued", occurred_at: "2026-08-16T00:00:00Z" },
        {
          from_status: "running",
          to_status: "failed",
          reason: "執行失敗",
          occurred_at: "2026-08-16T00:02:00Z",
        },
      ],
      attempts: [
        {
          run_attempt_id: OTHER_RUN,
          attempt_number: 1,
          provider: "future_provider",
          provider_run_id: "temporary-provider-id",
          error_class: "future_error",
          error_message: "執行失敗",
          started_at: "2026-08-16T00:00:01Z",
          finished_at: "2026-08-16T00:02:00Z",
        },
      ],
    },
    readable: true,
  },
  {
    name: "wire facts with empty optional collections and false withheld flag",
    body: { ...source, skill_withheld: false, transitions: [], attempts: [] },
    readable: true,
  },
  ...[0, -1, Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER].map((attempt_number) => ({
    name: `wire facts with exact integer attempt number ${attempt_number}`,
    body: {
      ...source,
      attempts: [{ run_attempt_id: OTHER_RUN, attempt_number, provider: "unassigned" }],
    },
    readable: true,
  })),
  ...[undefined, null, 42, {}, [], "", "future_status", "constructor", "__proto__"].map(
    (status, index) => ({
      name: `wire facts with invalid status ${index}`,
      body: { ...source, status },
      readable: false,
    }),
  ),
  ...["provider", "created_at"].flatMap((field) =>
    [undefined, null, 42, {}, []].map((value, index) => ({
      name: `wire facts with non-text ${field} ${index}`,
      body: { ...source, [field]: value },
      readable: false,
    })),
  ),
  ...["created_at", "started_at", "finished_at", "cancel_requested_at"].flatMap((field) =>
    ["", "not-a-time", "2026-99-99T00:00:00Z"].map((value, index) => ({
      name: `wire facts with unreadable ${field} ${index}`,
      body: { ...source, [field]: value },
      readable: false,
    })),
  ),
  ...["started_at", "finished_at", "cancel_requested_at", "status_reason"].flatMap((field) =>
    [null, 42, {}, []].map((value, index) => ({
      name: `wire facts with non-text optional ${field} ${index}`,
      body: { ...source, [field]: value },
      readable: false,
    })),
  ),
  ...[null, 0, "false", {}, []].map((skill_withheld, index) => ({
    name: `wire facts with non-boolean withheld flag ${index}`,
    body: { ...source, skill_withheld },
    readable: false,
  })),
  ...["transitions", "attempts"].flatMap((field) =>
    [null, 42, {}, "unavailable", [null], [[]], [{}]].map((value, index) => ({
      name: `wire facts with invalid ${field} collection ${index}`,
      body: { ...source, [field]: value },
      readable: false,
    })),
  ),
  ...[
    { to_status: undefined },
    { to_status: 42 },
    { from_status: null },
    { reason: {} },
    { occurred_at: undefined },
    { occurred_at: 42 },
    { occurred_at: "not-a-time" },
  ].map((patch, index) => ({
    name: `wire facts with invalid transition ${index}`,
    body: {
      ...source,
      transitions: [{ to_status: "queued", occurred_at: "2026-08-16T00:00:00Z", ...patch }],
    },
    readable: false,
  })),
  ...[
    { run_attempt_id: undefined },
    { run_attempt_id: "not-a-uuid" },
    { attempt_number: undefined },
    { attempt_number: null },
    { attempt_number: "1" },
    { attempt_number: 0.5 },
    { attempt_number: Number.MAX_SAFE_INTEGER + 1 },
    { attempt_number: Number.MIN_SAFE_INTEGER - 1 },
    { provider: null },
    { provider_run_id: {} },
    { error_class: 42 },
    { error_message: [] },
    { started_at: "not-a-time" },
    { finished_at: null },
  ].map((patch, index) => ({
    name: `wire facts with invalid attempt ${index}`,
    body: {
      ...source,
      attempts: [
        { run_attempt_id: OTHER_RUN, attempt_number: 1, provider: "unassigned", ...patch },
      ],
    },
    readable: false,
  })),
  ...["skill_id", "skill_version_id", "test_case_snapshot_id"].map((field) => ({
    name: `missing ${field}`,
    body: { ...source, [field]: undefined },
    readable: false,
  })),
  ...["skill_id", "skill_version_id", "test_case_snapshot_id", "test_case_id"].flatMap((field) =>
    [
      { name: "null", value: null },
      { name: "numeric", value: 42 },
      { name: "object", value: {} },
      { name: "array", value: [RUN] },
      { name: "empty", value: "" },
      { name: "malformed", value: "not-a-uuid" },
      { name: "URL suffix", value: `${RUN}?another=source` },
    ].map(({ name, value }) => ({
      name: `${name} ${field}`,
      body: { ...source, [field]: value },
      readable: false,
    })),
  ),
  { name: "null source", body: null, readable: false },
  { name: "array source", body: [], readable: false },
  { name: "numeric source", body: 42, readable: false },
  { name: "boolean source", body: true, readable: false },
  { name: "string source", body: RUN, readable: false },
  { name: "missing identity", body: { ...source, run_id: undefined }, readable: false },
  { name: "numeric identity", body: { ...source, run_id: 42 }, readable: false },
  { name: "null identity", body: { ...source, run_id: null }, readable: false },
  { name: "foreign Run identity", body: { ...source, run_id: OTHER_RUN }, readable: false },
  {
    name: "missing cleanup status",
    body: { ...source, cleanup_status: undefined },
    readable: false,
  },
  ...[
    { name: "unanswered continuation", room: { answered: false, rounds_left: 1 }, readable: true },
    { name: "answered continuation", room: { answered: true, rounds_left: 0 }, readable: true },
    { name: "exhausted continuation", room: { answered: false, rounds_left: 0 }, readable: true },
    {
      name: "largest exact continuation count",
      room: { answered: false, rounds_left: 9007199254740991 },
      readable: true,
    },
    { name: "null continuation", room: null, readable: false },
    { name: "array continuation", room: [], readable: false },
    { name: "primitive continuation", room: "unavailable", readable: false },
    { name: "empty continuation", room: {}, readable: false },
    { name: "missing continuation count", room: { answered: false }, readable: false },
    { name: "missing continuation disposition", room: { rounds_left: 1 }, readable: false },
    {
      name: "text continuation disposition",
      room: { answered: "false", rounds_left: 1 },
      readable: false,
    },
    {
      name: "numeric continuation disposition",
      room: { answered: 0, rounds_left: 1 },
      readable: false,
    },
    {
      name: "text continuation count",
      room: { answered: false, rounds_left: "1" },
      readable: false,
    },
    {
      name: "null continuation count",
      room: { answered: false, rounds_left: null },
      readable: false,
    },
    {
      name: "negative continuation count",
      room: { answered: false, rounds_left: -1 },
      readable: false,
    },
    {
      name: "fractional continuation count",
      room: { answered: false, rounds_left: 0.5 },
      readable: false,
    },
    {
      name: "inexact continuation count",
      room: { answered: false, rounds_left: 9007199254740992 },
      readable: false,
    },
  ].map(({ name, room, readable }) => ({
    name,
    body: { ...source, continuation: room },
    readable,
  })),
  {
    name: "unfamiliar cleanup and failure labels",
    body: {
      ...source,
      cleanup_status: {
        value: "future_cleanup",
        label: "future_cleanup",
        note: "這個平台版本沒有這個清理狀態的說明,值照原樣顯示,不猜測它的意思。",
      },
      failure_class: {
        value: "future_failure",
        label: "future_failure",
        note: "這個平台版本沒有這個失敗類別的說明,值照原樣顯示,不猜測它的意思。",
      },
    },
    readable: true,
  },
  ...["cleanup_status", "failure_class"].flatMap((field) =>
    [
      { name: "null", label: null },
      { name: "primitive", label: "cleaned" },
      { name: "array", label: [] },
      {
        name: "non-text value",
        label: { value: {}, label: "已清理", note: "沙箱與其資源已回收。" },
      },
      {
        name: "non-text label",
        label: { value: "cleaned", label: {}, note: "沙箱與其資源已回收。" },
      },
      { name: "missing note", label: { value: "cleaned", label: "已清理" } },
      { name: "non-text note", label: { value: "cleaned", label: "已清理", note: {} } },
    ].map(({ name, label }) => ({
      name: `${name} ${field}`,
      body: { ...source, [field]: label },
      readable: false,
    })),
  ),
]) {
  test(`Run reads classify ${name} without caching another source`, async () => {
    vi.useFakeTimers();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const fetch = vi.fn(() => Promise.resolve(new Response(JSON.stringify(body))));
    vi.stubGlobal("fetch", fetch);
    try {
      await act(async () => {
        root.render(
          <QueryClientProvider client={client}>
            <RunReader />
          </QueryClientProvider>,
        );
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(fetch).toHaveBeenCalledWith(
        `/runs/${RUN}`,
        expect.objectContaining({ credentials: "include" }),
      );
      expect(container.textContent).toBe(readable ? "loaded" : "unreadable");
      const state = client.getQueryState(queryKeys.runs.detail(RUN));
      expect(state?.status).toBe(readable ? "success" : "error");
      if (readable) {
        expect(state?.data).toEqual(body);
        expect(state?.error).toBeNull();
      } else {
        expect(state?.data).toBeUndefined();
        expect(state?.error).toEqual(new Error("Invalid Run response"));
      }
    } finally {
      await act(async () => root.unmount());
      client.clear();
      container.remove();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });
}

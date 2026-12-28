import { expect, test } from "vitest";
import { readCreationTrace, type CreationTracePage } from "./creation-trace.model";

function page(): CreationTracePage {
  return {
    session_id: "s1",
    revision: 2,
    state: "waiting_input",
    total_events: 2,
    details_missing: 1,
    history_complete: true,
    next_after: 2,
    has_more: false,
    events: [
      { revision: 1, event_type: "legacy", state: null, occurred_at: "2026-11-10T00:00:00Z" },
      {
        revision: 2,
        event_type: "attempt_settled",
        state: "waiting_input",
        occurred_at: "2026-11-10T00:01:00Z",
        details: {
          schema_version: 1,
          steps: 1,
          tool_calls: 0,
          known_cost_credits: 0,
          usage_unknown: true,
          model: {
            outcome: "clarification",
            requested_tool: "",
            duration_ms: null,
            cost_credits: null,
          },
        },
      },
    ],
  };
}

test("creation trace preserves legacy unknowns, known zero and incomplete model usage", () => {
  const result = readCreationTrace(page(), "s1", 0, 2);
  expect(result.events[0].state).toBeNull();
  expect(result.events[0].details).toBeUndefined();
  expect(result.events[1].details?.known_cost_credits).toBe(0);
  expect(result.events[1].details?.usage_unknown).toBe(true);
  expect(result.events[1].details?.model?.cost_credits).toBeNull();
  expect(result.events[1].details?.model?.duration_ms).toBeNull();
});

test.each([
  [
    "another session",
    (p: CreationTracePage) => {
      p.session_id = "s2";
    },
  ],
  [
    "old revision",
    (p: CreationTracePage) => {
      p.revision = 1;
    },
  ],
  [
    "duplicate revision",
    (p: CreationTracePage) => {
      p.events[1].revision = 1;
      p.next_after = 1;
    },
  ],
  [
    "wrong cursor",
    (p: CreationTracePage) => {
      p.next_after = 1;
    },
  ],
  [
    "invented total",
    (p: CreationTracePage) => {
      p.total_events = 3;
    },
  ],
  [
    "missing detail total",
    (p: CreationTracePage) => {
      p.details_missing = 3;
    },
  ],
  [
    "unreachable next page",
    (p: CreationTracePage) => {
      p.has_more = true;
    },
  ],
  [
    "unknown state",
    (p: CreationTracePage) => {
      Object.assign(p.events[0], { state: "made_up" });
    },
  ],
  [
    "unknown detail format",
    (p: CreationTracePage) => {
      Object.assign(p.events[1].details!, { schema_version: 2 });
    },
  ],
  [
    "unknown model outcome",
    (p: CreationTracePage) => {
      Object.assign(p.events[1].details!.model!, { outcome: "secret" });
    },
  ],
  [
    "unknown tool",
    (p: CreationTracePage) => {
      Object.assign(p.events[1].details!.model!, { requested_tool: "shell" });
    },
  ],
  [
    "private detail",
    (p: CreationTracePage) => {
      Object.assign(p.events[1].details!, { prompt: "canary" });
    },
  ],
  [
    "private model data",
    (p: CreationTracePage) => {
      Object.assign(p.events[1].details!.model!, { key: "canary" });
    },
  ],
  [
    "negative cost",
    (p: CreationTracePage) => {
      p.events[1].details!.known_cost_credits = -1;
    },
  ],
  [
    "nonfinite cost",
    (p: CreationTracePage) => {
      p.events[1].details!.model!.cost_credits = Infinity;
    },
  ],
  [
    "absent cost",
    (p: CreationTracePage) => {
      Reflect.deleteProperty(p.events[1].details!.model!, "cost_credits");
    },
  ],
  [
    "negative duration",
    (p: CreationTracePage) => {
      p.events[1].details!.model!.duration_ms = -1;
    },
  ],
  [
    "invalid date",
    (p: CreationTracePage) => {
      p.events[0].occurred_at = "unknown";
    },
  ],
  [
    "oversized page",
    (p: CreationTracePage) => {
      p.events = Array.from({ length: 101 }, () => p.events[0]);
    },
  ],
] as const)("creation trace rejects %s without manufacturing an empty history", (_, alter) => {
  const value = page();
  alter(value);
  expect(() => readCreationTrace(value, "s1", 0, 2)).toThrow(/創作步驟紀錄/);
});

test("creation trace accepts gaps without inventing absent events and validates exact cursor boundaries", () => {
  const value = page();
  value.total_events = 1;
  value.history_complete = false;
  value.events.shift();
  value.details_missing = 0;
  expect(readCreationTrace(value, "s1", 1, 2).events).toHaveLength(1);
  expect(() => readCreationTrace(value, "s1", 2, 2)).toThrow();
  value.events = [];
  value.next_after = Number.MAX_SAFE_INTEGER;
  expect(readCreationTrace(value, "s1", Number.MAX_SAFE_INTEGER, 2).events).toEqual([]);
});

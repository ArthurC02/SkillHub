import { expect, test } from "vitest";
import { findRunObservation } from "./create.model";
import {
  readToolObservation,
  observationEvaluationLabel,
  criterionResultLabel,
  criterionCountsText,
} from "./tool-observation.model";

test.each([
  [undefined, "無結果"],
  ["passed", "通過"],
  ["constructor", "constructor"],
  ["toString", "toString"],
  ["__proto__", "__proto__"],
  ["future_result", "future_result"],
])("criterion %s remains the text %s", (value, expected) => {
  expect(criterionResultLabel(value)).toBe(expected);
});

test("unrecognised and absent criterion results remain unconfirmed counts", () => {
  expect(
    criterionCountsText([
      { result: "passed" },
      { result: "passed" },
      { result: "failed" },
      { result: "undetermined" },
      { result: "undetermined" },
      { result: "undetermined" },
      { result: "future_result" },
      {},
    ]),
  ).toBe("通過 2／不通過 1／無法判定 3／判定未確認 2");
});

test.each([
  { name: "absent evaluation", value: undefined, expected: "無評估" },
  {
    name: "complete evidence with zero omissions",
    value: {
      status: "completed",
      overall: "met",
      evidence_complete: true,
      truncated: false,
      omitted_criteria: 0,
      omitted_findings: 0,
    },
    expected: "達成",
  },
  {
    name: "explicit unavailable evaluation",
    value: { evaluation_available: false },
    expected: "無評估",
  },
  {
    name: "unreported overall",
    value: { evaluation_available: true, status: "completed" },
    expected: "評估結果未提供",
  },
  {
    name: "unfamiliar evaluation status",
    value: { status: "constructor", overall: "met" },
    expected: "狀態：constructor",
  },
])("$name has a distinct observation label", ({ value, expected }) => {
  expect(observationEvaluationLabel(value)).toBe(expected);
});

test.each(["{", "null", "[]", "legacy tool sentence"])(
  "an unsupported tool record %s remains raw",
  (raw) => {
    expect(readToolObservation(raw)).toEqual({ kind: "raw" });
  },
);

test("an unavailable evaluation cannot revive stale positive details or counts", () => {
  expect(
    readToolObservation(
      JSON.stringify({
        run_id: "r1",
        execution_status: "succeeded",
        evaluation: {
          evaluation_available: false,
          overall: "met",
          criterion_results: [{ result: "passed" }],
          summary: "stale",
        },
      }),
    ),
  ).toEqual({
    kind: "run",
    run_id: "r1",
    execution_status: "succeeded",
    evaluation: { evaluation_available: false },
  });
});

test.each([-1, 0.5, 9007199254740992, {}, "2"])(
  "unreadable fetched bytes %s do not become a measurement",
  (bytes) => {
    expect(
      readToolObservation(
        JSON.stringify({ fetch: { url: "https://example.com", status: "ok", bytes, text: 42 } }),
      ),
    ).toEqual({
      kind: "fetch",
      fetch: { url: "https://example.com", status: "ok", bytes: undefined, text: undefined },
    });
  },
);

test("zero fetched bytes remain a measured zero", () => {
  expect(
    readToolObservation('{"fetch":{"url":"https://example.com","status":"ok","bytes":0}}'),
  ).toMatchObject({ kind: "fetch", fetch: { bytes: 0 } });
});

test("linked Run observations match UUID case and do not adopt another Run", () => {
  const id = "AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE";
  const messages = [id, "11111111-1111-4111-8111-111111111111"].map((run_id) => ({
    role: "tool" as const,
    content: JSON.stringify({
      run_id,
      execution_status: "succeeded",
      evaluation: { overall: "met" },
    }),
  }));
  expect(findRunObservation(messages, id.toLowerCase())).toMatchObject({
    run_id: id,
    execution_status: "succeeded",
  });
});

test.each([
  { name: "non-text fetch URL", value: { fetch: { url: {}, status: "ok" } } },
  { name: "non-text fetch status", value: { fetch: { url: "https://example.com", status: {} } } },
  {
    name: "mixed fetch and Run result",
    value: { fetch: { url: "https://example.com", status: "ok" }, run_id: "r1" },
  },
  { name: "non-text Run state", value: { run_id: "r1", execution_status: {} } },
  { name: "missing Run identity", value: { execution_status: "succeeded" } },
])("a tool result with $name cannot become a structured observation", ({ value }) => {
  expect(readToolObservation(JSON.stringify(value)).kind).toBe("raw");
});

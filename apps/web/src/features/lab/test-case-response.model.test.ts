import { expect, test } from "vitest";
import { readTestCase } from "./test-case-response.model";
import { TEST_CASE as FIXTURE_TEST_CASE, platformResponse } from "../../testing/fixtures/platform";

const TEST_CASE = "abcdef33-3333-4333-8333-333333333333";
const detail = {
  ...(platformResponse(`/test-cases/${FIXTURE_TEST_CASE}`).body as Record<string, unknown>),
  test_case_id: TEST_CASE,
};
const criterion = { id: "c1", text: "完成任務", source: "user", confirmed_at: null };
const rubric = { version: "v1", items: [{ id: "c1", text: "引用結果", evidence_required: true }] };

test.each([
  ["complete", detail],
  [
    "empty collections",
    { ...detail, acceptance_criteria: [], simulated_user_facts: [], rubric: undefined },
  ],
  ["uppercase identity", { ...detail, test_case_id: TEST_CASE.toUpperCase() }],
  ["empty editable text", { ...detail, name: "", user_prompt: "" }],
  ["unconfirmed criterion", { ...detail, acceptance_criteria: [criterion] }],
  [
    "suggested criterion",
    { ...detail, acceptance_criteria: [{ ...criterion, source: "suggested" }] },
  ],
  ["rubric", { ...detail, acceptance_criteria: [criterion], rubric }],
  ["zero weight", { ...detail, rubric: { ...rubric, items: [{ ...rubric.items[0], weight: 0 }] } }],
  [
    "future check kind",
    {
      ...detail,
      acceptance_criteria: [
        {
          ...criterion,
          check: { kind: "future_kind", children: [{ kind: "judge", values: [], at_least: 0 }] },
        },
      ],
    },
  ],
  ["additional fields", { ...detail, extra: "preserved" }],
] as const)("Test Case detail with %s preserves the complete response", (_name, body) => {
  expect(readTestCase(body, TEST_CASE.toUpperCase())).toEqual(body);
});

const invalid: [string, unknown][] = [
  ["null", null],
  ["array", []],
  ["primitive", "unavailable"],
  ["another Test Case", { ...detail, test_case_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }],
  ["invalid Test Case ID", { ...detail, test_case_id: "not-a-uuid" }],
  ["invalid Skill ID", { ...detail, skill_id: "not-a-uuid" }],
  ["missing criteria", { ...detail, acceptance_criteria: undefined }],
  ["null criteria", { ...detail, acceptance_criteria: null }],
  ["object criteria", { ...detail, acceptance_criteria: {} }],
  ["null criterion", { ...detail, acceptance_criteria: [null] }],
  ["missing criterion ID", { ...detail, acceptance_criteria: [{ ...criterion, id: undefined }] }],
  ["duplicate criterion ID", { ...detail, acceptance_criteria: [criterion, criterion] }],
  [
    "missing criterion text",
    { ...detail, acceptance_criteria: [{ ...criterion, text: undefined }] },
  ],
  [
    "unknown criterion source",
    { ...detail, acceptance_criteria: [{ ...criterion, source: "automated" }] },
  ],
  [
    "missing confirmation",
    { ...detail, acceptance_criteria: [{ ...criterion, confirmed_at: undefined }] },
  ],
  [
    "unreadable confirmation",
    { ...detail, acceptance_criteria: [{ ...criterion, confirmed_at: "not-a-time" }] },
  ],
  ["null rubric", { ...detail, rubric: null }],
  ["array rubric", { ...detail, rubric: [] }],
  ["missing rubric version", { ...detail, rubric: { items: [] } }],
  ["missing rubric items", { ...detail, rubric: { version: "v1" } }],
  ["null rubric item", { ...detail, rubric: { ...rubric, items: [null] } }],
  [
    "missing rubric ID",
    { ...detail, rubric: { ...rubric, items: [{ ...rubric.items[0], id: undefined }] } },
  ],
  [
    "missing rubric text",
    { ...detail, rubric: { ...rubric, items: [{ ...rubric.items[0], text: undefined }] } },
  ],
  [
    "unreadable evidence flag",
    { ...detail, rubric: { ...rubric, items: [{ ...rubric.items[0], evidence_required: "yes" }] } },
  ],
  [
    "unreadable weight",
    { ...detail, rubric: { ...rubric, items: [{ ...rubric.items[0], weight: "1" }] } },
  ],
  [
    "nonfinite weight",
    { ...detail, rubric: { ...rubric, items: [{ ...rubric.items[0], weight: Infinity }] } },
  ],
  ["null check", { ...detail, acceptance_criteria: [{ ...criterion, check: null }] }],
  ["missing check kind", { ...detail, acceptance_criteria: [{ ...criterion, check: {} }] }],
  ["empty check kind", { ...detail, acceptance_criteria: [{ ...criterion, check: { kind: "" } }] }],
  [
    "unreadable check values",
    {
      ...detail,
      acceptance_criteria: [{ ...criterion, check: { kind: "future_kind", values: [null] } }],
    },
  ],
  [
    "unreadable check children",
    {
      ...detail,
      acceptance_criteria: [{ ...criterion, check: { kind: "future_kind", children: {} } }],
    },
  ],
  [
    "unreadable nested check",
    {
      ...detail,
      acceptance_criteria: [{ ...criterion, check: { kind: "future_kind", children: [null] } }],
    },
  ],
  [
    "fractional at_least",
    { ...detail, acceptance_criteria: [{ ...criterion, check: { kind: "each", at_least: 0.5 } }] },
  ],
  [
    "negative at_least",
    { ...detail, acceptance_criteria: [{ ...criterion, check: { kind: "each", at_least: -1 } }] },
  ],
  ["missing simulated facts", { ...detail, simulated_user_facts: undefined }],
  ["unreadable simulated facts", { ...detail, simulated_user_facts: {} }],
  ["unreadable simulated fact", { ...detail, simulated_user_facts: [null] }],
];
for (const field of ["name", "user_prompt", "created_at", "updated_at"]) {
  invalid.push([`missing ${field}`, { ...detail, [field]: undefined }]);
  invalid.push([`unreadable ${field}`, { ...detail, [field]: {} }]);
}
for (const field of ["created_at", "updated_at"])
  invalid.push([`invalid ${field}`, { ...detail, [field]: "not-a-time" }]);

test.each(invalid)("Test Case detail with %s is unreadable", (_name, body) => {
  expect(() => readTestCase(body, TEST_CASE)).toThrow("Invalid test case response");
});

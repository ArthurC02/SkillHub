import { afterEach, expect, test, vi } from "vitest";
import { ApiError } from "../../core/api/client";
import { ACTIVITY, OTHER_RUN } from "../../testing/fixtures/platform";
import { activityUnavailable, listActivity } from "./activity.service";

const ROW = ACTIVITY.items[0];
const PAGE = { ...ACTIVITY, items: [ROW] };
const withRow = (patch: Record<string, unknown>) => ({ ...PAGE, items: [{ ...ROW, ...patch }] });

afterEach(() => vi.unstubAllGlobals());

function reply(body: unknown) {
  const fetch = vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status: 200 })));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

test.each([
  ["complete", ACTIVITY],
  ["empty", { ...PAGE, items: [] }],
  [
    "reordered complete sources",
    { ...PAGE, sources: ["publishing", "packaging", "creation", "evaluation", "run"] },
  ],
  [
    "unknown item kind",
    withRow({ kind: "future_kind", continuation: { kind: "future_continuation" } }),
  ],
  [
    "unknown kind without a usable target",
    withRow({ kind: "future_kind", continuation: { kind: "run" } }),
  ],
  ["unknown kind with supported continuation", withRow({ kind: "future_kind" })],
  [
    "unknown status value",
    withRow({ status: { value: "future_status", label: "等待擁有者確認", note: "" } }),
  ],
  ["optional context absent", withRow({ context: undefined })],
  ["empty context", withRow({ context: {} })],
  [
    "equivalent UUID spelling",
    withRow({ continuation: { kind: "run", run_id: OTHER_RUN.toUpperCase() } }),
  ],
  [
    "all owner kinds",
    {
      ...ACTIVITY,
      items: [
        ...ACTIVITY.items,
        {
          ...ROW,
          kind: "creation_session",
          source_id: "e1111111-1111-4111-8111-111111111111",
          continuation: {
            kind: "creation_session",
            session_id: "e1111111-1111-4111-8111-111111111111",
          },
        },
      ],
    },
  ],
  ["opaque cursor and extra metadata", { ...PAGE, next_cursor: "opaque /?=&下一頁", extra: true }],
])("a %s activity page preserves its facts", async (_name, body) => {
  const fetch = reply(body);
  await expect(listActivity()).resolves.toEqual(body);
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    "/me/activity?limit=50",
    expect.objectContaining({ credentials: "include" }),
  );
});

test("activity encodes its opaque request cursor without interpreting it", async () => {
  const fetch = reply(PAGE);
  await expect(listActivity("opaque /?=&下一頁")).resolves.toEqual(PAGE);
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    "/me/activity?limit=50&cursor=opaque+%2F%3F%3D%26%E4%B8%8B%E4%B8%80%E9%A0%81",
    expect.anything(),
  );
});

test.each([
  ["null", null],
  ["array", []],
  ["empty object", {}],
  ["missing completeness", { ...PAGE, complete: undefined }],
  ["incomplete success", { ...PAGE, complete: false }],
  ["string completeness", { ...PAGE, complete: "true" }],
  ["missing source evidence", { ...PAGE, sources: undefined }],
  ["missing owner", { ...PAGE, sources: ["run", "evaluation", "creation", "packaging"] }],
  ["repeated owner", { ...PAGE, sources: ["run", "evaluation", "creation", "packaging", "run"] }],
  [
    "unknown owner",
    { ...PAGE, sources: ["run", "evaluation", "creation", "packaging", "unknown"] },
  ],
  [
    "coerced owner",
    { ...PAGE, sources: [["run"], "evaluation", "creation", "packaging", "publishing"] },
  ],
  ["missing items", { ...PAGE, items: undefined }],
  ["non-array items", { ...PAGE, items: {} }],
  ["null item", { ...PAGE, items: [null] }],
  ["mixed malformed items", { ...PAGE, items: [ROW, {}] }],
  ["duplicate item identity", { ...PAGE, items: [ROW, ROW] }],
  ...[
    "kind",
    "source_id",
    "summary",
    "classification",
    "status",
    "activity_at",
    "continuation",
  ].map((field): [string, unknown] => ["missing " + field, withRow({ [field]: undefined })]),
  ["unknown classification", withRow({ classification: "success" })],
  ["invalid timestamp", withRow({ activity_at: "not-a-date" })],
  ...["kind", "source_id", "summary"].map((field): [string, unknown] => [
    "non-text " + field,
    withRow({ [field]: 0 }),
  ]),
  ...["value", "label", "note"].map((field): [string, unknown] => [
    "missing status " + field,
    withRow({ status: { ...ROW.status, [field]: undefined } }),
  ]),
  ["non-text status label", withRow({ status: { ...ROW.status, label: {} } })],
  ["null context", withRow({ context: null })],
  ["array context", withRow({ context: [] })],
  ...["skill_id", "skill_version_id", "test_case_id"].map((field): [string, unknown] => [
    "invalid context " + field,
    withRow({ context: { [field]: "invalid-id" } }),
  ]),
  ...["skill_name", "artifact_name", "publisher", "publication_name"].map(
    (field): [string, unknown] => [
      "non-text context " + field,
      withRow({ context: { [field]: [] } }),
    ],
  ),
  ["missing continuation kind", withRow({ continuation: {} })],
  ["invalid Run target", withRow({ continuation: { kind: "run", run_id: "invalid-id" } })],
  ["missing Run target", withRow({ continuation: { kind: "run" } })],
  [
    "inconsistent continuation kind",
    withRow({
      continuation: {
        kind: "packaging_artifact",
        artifact_id: "e1111111-1111-4111-8111-111111111111",
      },
    }),
  ],
  [
    "invalid Creation target",
    withRow({
      kind: "creation_session",
      continuation: { kind: "creation_session", session_id: null },
    }),
  ],
  [
    "invalid Packaging target",
    withRow({
      kind: "packaging_artifact",
      continuation: { kind: "packaging_artifact", artifact_id: "invalid-id" },
    }),
  ],
  [
    "missing Publication target",
    withRow({
      kind: "skill_publication",
      continuation: { kind: "skill_publication", publisher: "owner" },
    }),
  ],
  [
    "blank Publication target",
    withRow({
      kind: "skill_publication",
      continuation: { kind: "skill_publication", publisher: "owner", publication_name: " " },
    }),
  ],
  ["empty cursor", { ...PAGE, next_cursor: "" }],
  ["non-text cursor", { ...PAGE, next_cursor: 0 }],
  ["repeated cursor", { ...PAGE, next_cursor: "same-cursor" }],
])("an activity page with %s cannot establish completeness", async (_name, body) => {
  reply(body);
  await expect(listActivity("same-cursor")).rejects.toThrow("Invalid activity response");
});

test.each([
  [
    "known failed owners",
    {
      complete: false,
      unavailable_sources: ["evaluation", "publishing"],
      error: "完整活動目前無法讀取，請稍後再試。",
    },
  ],
  ["one failed owner", { complete: false, unavailable_sources: ["run"], error: "" }],
])("a failure with %s preserves source evidence", (_name, body) => {
  expect(activityUnavailable(new ApiError(503, "unavailable", body))).toEqual(body);
});

test.each([
  null,
  [],
  {},
  { complete: true, unavailable_sources: ["run"], error: "unavailable" },
  { complete: false, unavailable_sources: [], error: "unavailable" },
  { complete: false, unavailable_sources: ["unknown"], error: "unavailable" },
  { complete: false, unavailable_sources: ["run", "unknown"], error: "unavailable" },
  { complete: false, unavailable_sources: [["run"]], error: "unavailable" },
  { complete: false, unavailable_sources: ["run", "run"], error: "unavailable" },
  { complete: false, unavailable_sources: ["run"] },
])("malformed activity failure evidence %j does not invent source details", (body) => {
  expect(activityUnavailable(new ApiError(503, "unavailable", body))).toBeUndefined();
});

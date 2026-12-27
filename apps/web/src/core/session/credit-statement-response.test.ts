import { afterEach, expect, test, vi } from "vitest";
import { getCreditStatement } from "./credits.service";

const ENTRY = {
  id: "e1111111-1111-4111-8111-111111111111",
  kind: "debit",
  label: "試跑",
  delta_credits: -20,
  estimated: true,
  created_at: "2026-09-12T08:00:00Z",
  run_id: "9b1d4f2e-77c3-4a2b-8f10-3c9e5a6b7d20",
};
const PAGE = { entries: [ENTRY], note: "花了多少，以這裡為準。" };

afterEach(() => vi.unstubAllGlobals());

function reply(body: unknown) {
  const fetch = vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status: 200 })));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

test.each([
  ["populated", PAGE],
  ["empty", { entries: [], note: "" }],
  ["opaque continuation", { ...PAGE, next_before: "opaque /?=&下一頁" }],
  [
    "equivalent UUID spelling",
    {
      ...PAGE,
      entries: [{ ...ENTRY, id: ENTRY.id.toUpperCase(), run_id: ENTRY.run_id.toUpperCase() }],
    },
  ],
  ["optional Run absent", { ...PAGE, entries: [{ ...ENTRY, run_id: undefined }] }],
  [
    "safe integer boundaries",
    {
      ...PAGE,
      entries: [
        { ...ENTRY, delta_credits: -9007199254740991 },
        { ...ENTRY, id: "e2222222-2222-4222-8222-222222222222", delta_credits: 9007199254740991 },
      ],
    },
  ],
  [
    "all entry kinds",
    {
      ...PAGE,
      entries: ["debit", "grant", "topup", "adjustment"].map((kind, index) => ({
        ...ENTRY,
        id: `e3333333-3333-4333-8333-00000000000${index}`,
        kind,
        delta_credits: 0,
        estimated: false,
      })),
    },
  ],
  ["extra metadata", { ...PAGE, extra: true, entries: [{ ...ENTRY, extra: { value: true } }] }],
])("a complete %s credit statement preserves the response", async (_name, body) => {
  const fetch = reply(body);
  await expect(getCreditStatement()).resolves.toEqual(body);
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    "/me/credits/entries",
    expect.objectContaining({ credentials: "include" }),
  );
});

test("a statement request encodes the exact opaque cursor without changing it", async () => {
  const fetch = reply(PAGE);
  await expect(getCreditStatement("opaque /?=&下一頁")).resolves.toEqual(PAGE);
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    "/me/credits/entries?before=opaque%20%2F%3F%3D%26%E4%B8%8B%E4%B8%80%E9%A0%81",
    expect.anything(),
  );
});

test.each([
  ["null", null],
  ["array", []],
  ["empty object", {}],
  ["missing entries", { note: PAGE.note }],
  ["null entries", { ...PAGE, entries: null }],
  ["object entries", { ...PAGE, entries: {} }],
  ["missing note", { entries: [] }],
  ["non-text note", { ...PAGE, note: false }],
  ["empty cursor", { ...PAGE, next_before: "" }],
  ["whitespace cursor", { ...PAGE, next_before: "  " }],
  ["null cursor", { ...PAGE, next_before: null }],
  ["non-text cursor", { ...PAGE, next_before: 5 }],
  ["null entry", { ...PAGE, entries: [null] }],
  ["array entry", { ...PAGE, entries: [[]] }],
  ["mixed invalid rows", { ...PAGE, entries: [ENTRY, { ...ENTRY, id: "invalid" }] }],
  ["duplicate entry identity", { ...PAGE, entries: [ENTRY, ENTRY] }],
  [
    "equivalent duplicate identity",
    { ...PAGE, entries: [ENTRY, { ...ENTRY, id: ENTRY.id.toUpperCase() }] },
  ],
  ...Object.keys(ENTRY)
    .filter((field) => field !== "run_id")
    .map((field): [string, unknown] => [
      "missing " + field,
      { ...PAGE, entries: [{ ...ENTRY, [field]: undefined }] },
    ]),
  ...["id", "run_id"].flatMap((field) =>
    [null, "", "not-a-uuid", 5].map((value): [string, unknown] => [
      field + "=" + String(value),
      { ...PAGE, entries: [{ ...ENTRY, [field]: value }] },
    ]),
  ),
  ...[undefined, null, "-20", 1.5, 9007199254740992, -9007199254740992].map(
    (value): [string, unknown] => [
      "delta=" + String(value),
      { ...PAGE, entries: [{ ...ENTRY, delta_credits: value }] },
    ],
  ),
  ["unknown kind", { ...PAGE, entries: [{ ...ENTRY, kind: "payment" }] }],
  ["non-text label", { ...PAGE, entries: [{ ...ENTRY, label: {} }] }],
  ["string estimate marker", { ...PAGE, entries: [{ ...ENTRY, estimated: "false" }] }],
  ["invalid timestamp", { ...PAGE, entries: [{ ...ENTRY, created_at: "not-a-date" }] }],
  ["non-text timestamp", { ...PAGE, entries: [{ ...ENTRY, created_at: 0 }] }],
])("an invalid %s credit statement is a read failure", async (_name, body) => {
  reply(body);
  await expect(getCreditStatement()).rejects.toThrow("Invalid credit statement response");
});

test("a continuation that repeats the requested cursor is a read failure", async () => {
  reply({ ...PAGE, next_before: "same-cursor" });
  await expect(getCreditStatement("same-cursor")).rejects.toThrow(
    "Invalid credit statement response",
  );
});

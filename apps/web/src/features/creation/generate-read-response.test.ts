import { afterEach, expect, test, vi } from "vitest";
import { getGenerateAllowance, getGenerateFailures } from "./generate.service";

const ALLOWANCE = {
  remaining_today: 7,
  remaining_window: 18,
  window_resets_at: "2026-11-20T00:00:00Z",
  limits: { daily: 10, window: 20, window_days: 30 },
};
const FAILURE = {
  occurred_at: "2026-11-10T00:00:00Z",
  failure: "blocked",
  attempts: 2,
  codes: ["name-invalid"],
  truncated: false,
  collision: false,
};

afterEach(() => vi.unstubAllGlobals());

function reply(body: unknown, status = 200) {
  const fetch = vi.fn(() => Promise.resolve(Response.json(body, { status })));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

test.each<[string, unknown]>([
  ["current counters", ALLOWANCE],
  ["zero remaining", { ...ALLOWANCE, remaining_today: 0, remaining_window: 0 }],
  ["largest safe counter", { ...ALLOWANCE, remaining_today: Number.MAX_SAFE_INTEGER }],
  ["zero integer limits", { ...ALLOWANCE, limits: { daily: 0, window: 0, window_days: 0 } }],
  ["future fields", { ...ALLOWANCE, future: true }],
])("generation allowance preserves %s", async (_name, body) => {
  const fetch = reply(body);
  await expect(getGenerateAllowance()).resolves.toEqual(body);
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledWith("/skills/generate/allowance", expect.any(Object));
});

test.each<[string, unknown]>([
  ["null", null],
  ["array", []],
  ["empty body", {}],
  ["negative daily remainder", { ...ALLOWANCE, remaining_today: -1 }],
  ["negative window remainder", { ...ALLOWANCE, remaining_window: -1 }],
  ["unsafe remainder", { ...ALLOWANCE, remaining_today: Number.MAX_SAFE_INTEGER + 1 }],
  ["fractional remainder", { ...ALLOWANCE, remaining_window: 1.5 }],
  ["string remainder", { ...ALLOWANCE, remaining_today: "7" }],
  ["missing time", { ...ALLOWANCE, window_resets_at: undefined }],
  ["invalid time", { ...ALLOWANCE, window_resets_at: "not a date" }],
  ["missing limits", { ...ALLOWANCE, limits: undefined }],
  ["null limits", { ...ALLOWANCE, limits: null }],
  ...["daily", "window", "window_days"].flatMap((field): [string, unknown][] => [
    [`missing ${field}`, { ...ALLOWANCE, limits: { ...ALLOWANCE.limits, [field]: undefined } }],
    [
      `unsafe ${field}`,
      { ...ALLOWANCE, limits: { ...ALLOWANCE.limits, [field]: Number.MAX_SAFE_INTEGER + 1 } },
    ],
  ]),
])("generation allowance does not confirm %s", async (_name, body) => {
  reply(body);
  await expect(getGenerateAllowance()).rejects.toThrow("Invalid generate allowance response");
});

test.each<[string, unknown]>([
  ["an empty list", []],
  ["a complete row", [FAILURE]],
  ["zero attempts", [{ ...FAILURE, attempts: 0 }]],
  ["no optional details", [{ occurred_at: FAILURE.occurred_at, failure: "", attempts: 0 }]],
  ["two events at the same time", [FAILURE, { ...FAILURE, failure: "quota", attempts: 0 }]],
])("generation history preserves %s", async (_name, failures) => {
  const fetch = reply({ failures, future: true });
  await expect(getGenerateFailures()).resolves.toEqual({ failures });
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledWith("/skills/generate/failures", expect.any(Object));
});

test.each<[string, unknown]>([
  ["missing detail", { occurred_at: FAILURE.occurred_at }],
  ["unknown category", { ...FAILURE, failure: "future" }],
  ["prototype name", { ...FAILURE, failure: "constructor" }],
  ["missing attempts", { ...FAILURE, attempts: undefined }],
  ["negative attempts", { ...FAILURE, attempts: -1 }],
  ["excess attempts", { ...FAILURE, attempts: 3 }],
  ["fractional attempts", { ...FAILURE, attempts: 1.5 }],
  ["unsafe attempts", { ...FAILURE, attempts: Number.MAX_SAFE_INTEGER + 1 }],
  ["string attempts", { ...FAILURE, attempts: "2" }],
  ["null codes", { ...FAILURE, codes: null }],
  ["invalid code", { ...FAILURE, codes: [null] }],
  ["string truncation flag", { ...FAILURE, truncated: "false" }],
  ["null collision flag", { ...FAILURE, collision: null }],
])(
  "generation history keeps the event but reports unknown details for %s",
  async (_name, failure) => {
    reply({ failures: [failure, FAILURE] });
    await expect(getGenerateFailures()).resolves.toEqual({
      failures: [{ occurred_at: FAILURE.occurred_at, failure: "", attempts: 0 }, FAILURE],
    });
  },
);

test.each<[string, unknown]>([
  ["null", null],
  ["array", []],
  ["missing list", {}],
  ["non-array list", { failures: {} }],
  ["null event", { failures: [FAILURE, null] }],
  ["missing event time", { failures: [FAILURE, { ...FAILURE, occurred_at: undefined }] }],
  ["invalid event time", { failures: [FAILURE, { ...FAILURE, occurred_at: "unknown" }] }],
])("generation history does not turn %s into an empty or partial list", async (_name, body) => {
  reply(body);
  await expect(getGenerateFailures()).rejects.toThrow("Invalid generate failure history");
});

test.each([getGenerateAllowance, getGenerateFailures])(
  "a generation read keeps HTTP errors distinct from data",
  async (read) => {
    reply({ error: "not found" }, 404);
    await expect(read()).rejects.toMatchObject({ status: 404 });
  },
);

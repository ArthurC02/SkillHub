import { afterEach, expect, test, vi } from "vitest";
import { getCredits } from "./credits.service";
import { platformResponse } from "../../testing/fixtures/platform";

const BALANCE = {
  balance_credits: 120,
  debt_floor_credits: -50,
  estimated_session: { low_credits: 30, high_credits: 65, sample_size: 40, estimated: false },
  can_start: true,
};

afterEach(() => vi.unstubAllGlobals());

function reply(body: unknown) {
  const fetch = vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status: 200 })));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

test.each([
  ["measured", BALANCE],
  [
    "zero and fallback estimate",
    {
      ...BALANCE,
      balance_credits: 0,
      estimated_session: { low_credits: 30, high_credits: 30, sample_size: 0, estimated: true },
    },
  ],
  [
    "negative balance and explicit refusal",
    {
      ...BALANCE,
      balance_credits: -12,
      can_start: false,
      block_reason:
        "餘額不足以開始新的創作會話：目前 -12 點，這一場大約要 65 點，還差 77 點。請聯絡 operator 授予點數，或等待下次充值。",
    },
  ],
  ["optional reason absent", { ...BALANCE, can_start: false }],
  [
    "safe integer boundaries",
    { ...BALANCE, balance_credits: 9007199254740991, debt_floor_credits: -9007199254740991 },
  ],
  ["extra metadata", { ...BALANCE, extra: { enabled: true } }],
])("a complete %s credit balance preserves the response", async (_name, body) => {
  const fetch = reply(body);
  await expect(getCredits()).resolves.toEqual(body);
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    "/me/credits",
    expect.objectContaining({ credentials: "include" }),
  );
});

test.each([
  ["null", null],
  ["array", []],
  ["empty object", {}],
  ["balance-only fixture", { balance_credits: 120 }],
  ["missing estimate", { ...BALANCE, estimated_session: undefined }],
  ["null estimate", { ...BALANCE, estimated_session: null }],
  ["array estimate", { ...BALANCE, estimated_session: [] }],
  ["string eligibility", { ...BALANCE, can_start: "true" }],
  ["missing eligibility", { ...BALANCE, can_start: undefined }],
  ["non-text reason", { ...BALANCE, block_reason: 3 }],
  ["null reason", { ...BALANCE, block_reason: null }],
  [
    "missing estimate marker",
    { ...BALANCE, estimated_session: { ...BALANCE.estimated_session, estimated: undefined } },
  ],
  [
    "string estimate marker",
    { ...BALANCE, estimated_session: { ...BALANCE.estimated_session, estimated: "false" } },
  ],
  ...["balance_credits", "debt_floor_credits"].flatMap((field) =>
    [undefined, null, "120", 1.5, 9007199254740992, -9007199254740992].map(
      (value): [string, unknown] => [field + "=" + String(value), { ...BALANCE, [field]: value }],
    ),
  ),
  ...["low_credits", "high_credits", "sample_size"].flatMap((field) =>
    [undefined, null, "30", 1.5, 9007199254740992].map((value): [string, unknown] => [
      field + "=" + String(value),
      { ...BALANCE, estimated_session: { ...BALANCE.estimated_session, [field]: value } },
    ]),
  ),
])("an invalid %s credit balance is a read failure", async (_name, body) => {
  reply(body);
  await expect(getCredits()).rejects.toThrow("Invalid credit balance response");
});

test("the shared credit balance fixture includes the complete standing", () => {
  expect(platformResponse("/me/credits").body).toEqual({
    balance_credits: 120,
    debt_floor_credits: -50,
    estimated_session: { low_credits: 30, high_credits: 65, sample_size: 40, estimated: false },
    can_start: true,
  });
});

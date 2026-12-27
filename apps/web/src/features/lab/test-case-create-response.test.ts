import { afterEach, expect, test, vi } from "vitest";
import { createTestCase } from "./testcases.service";
import { TEST_CASE_DRAFT } from "../../testing/fixtures/platform";

afterEach(() => vi.unstubAllGlobals());

const SKILL = "abcdefab-1111-4111-8111-111111111111";
const CASE = "abcdefab-2222-4222-8222-222222222222";
const receipt = { ...TEST_CASE_DRAFT, test_case_id: CASE, skill_id: SKILL };

function reply(body: unknown) {
  const fetch = vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status: 201 })));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

test("a created test case preserves its receipt and the submitted task", async () => {
  const fetch = reply(receipt);
  await expect(createTestCase(SKILL, "資料摘要", "整理這份資料")).resolves.toEqual(receipt);
  expect(fetch).toHaveBeenCalledExactlyOnceWith("/test-cases", {
    method: "POST",
    credentials: "include",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ skill_id: SKILL, name: "資料摘要", user_prompt: "整理這份資料" }),
  });
});

test("a created test case canonicalizes its permanent identifiers", async () => {
  reply({ ...receipt, test_case_id: CASE.toUpperCase(), skill_id: SKILL.toUpperCase() });
  await expect(createTestCase(SKILL, "資料摘要", "整理這份資料")).resolves.toEqual(receipt);
});

for (const [name, body] of [
  ["null", null],
  ["empty receipt", {}],
  ["absent test case identifier", { ...receipt, test_case_id: undefined }],
  ["numeric test case identifier", { ...receipt, test_case_id: 7 }],
  ["blank test case identifier", { ...receipt, test_case_id: " " }],
  ["invalid test case identifier", { ...receipt, test_case_id: "not-an-id" }],
  ["absent skill", { ...receipt, skill_id: undefined }],
  ["numeric skill", { ...receipt, skill_id: 7 }],
  ["another skill", { ...receipt, skill_id: CASE }],
] as const) {
  test(`a ${name} cannot acknowledge creation of the submitted test case`, async () => {
    const fetch = reply(body);
    await expect(createTestCase(SKILL, "資料摘要", "整理這份資料")).rejects.toThrow(
      "Invalid test case creation response",
    );
    expect(fetch).toHaveBeenCalledTimes(1);
  });
}

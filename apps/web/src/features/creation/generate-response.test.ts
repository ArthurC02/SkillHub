import { afterEach, expect, test, vi } from "vitest";
import { ApiError } from "../../core/api/client";
import { SKILL, VERSION } from "../../testing/fixtures/platform";
import { generateSkill } from "./generate.service";

const RECEIPT = {
  skill_id: SKILL,
  version_id: VERSION,
  version_number: 1,
  content_hash: "sha256:skill",
  duplicate: false,
  findings: { errors: [], warnings: [], infos: [] },
  attempts: 1,
  generator_model: "stub",
  generator_prompt_version: "stub/v1",
};

afterEach(() => vi.unstubAllGlobals());

test.each([
  ["one attempt", RECEIPT],
  ["two attempts", { ...RECEIPT, attempts: 2 }],
  ["duplicate", { ...RECEIPT, duplicate: true }],
  ["empty provenance strings", { ...RECEIPT, generator_model: "", generator_prompt_version: "" }],
  ["additional fields", { ...RECEIPT, future: true }],
])("generation confirms a complete result with %s", async (_label, body) => {
  const fetch = vi.fn(() => Promise.resolve(Response.json(body, { status: 201 })));
  vi.stubGlobal("fetch", fetch);
  await expect(generateSkill({ task_description: "整理一份摘要" })).resolves.toEqual(body);
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledWith(
    "/skills/generate",
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ task_description: "整理一份摘要" }),
    }),
  );
});

test.each([
  ["null", null],
  ["array", []],
  ["empty object", {}],
  ["invalid Skill", { ...RECEIPT, skill_id: "missing" }],
  ["invalid Version", { ...RECEIPT, version_id: "missing" }],
  ["zero version number", { ...RECEIPT, version_number: 0 }],
  ["missing content hash", { ...RECEIPT, content_hash: undefined }],
  ["missing duplicate flag", { ...RECEIPT, duplicate: undefined }],
  ["incomplete findings", { ...RECEIPT, findings: { errors: [] } }],
  ["missing attempts", { ...RECEIPT, attempts: undefined }],
  ["string attempts", { ...RECEIPT, attempts: "1" }],
  ["zero attempts", { ...RECEIPT, attempts: 0 }],
  ["fractional attempts", { ...RECEIPT, attempts: 1.5 }],
  ["excess attempts", { ...RECEIPT, attempts: 3 }],
  ["unsafe attempts", { ...RECEIPT, attempts: Number.MAX_SAFE_INTEGER + 1 }],
  ["missing model", { ...RECEIPT, generator_model: undefined }],
  ["object model", { ...RECEIPT, generator_model: {} }],
  ["missing prompt version", { ...RECEIPT, generator_prompt_version: undefined }],
  ["null prompt version", { ...RECEIPT, generator_prompt_version: null }],
])("generation does not confirm a result with %s", async (_label, body) => {
  vi.stubGlobal("fetch", () => Promise.resolve(Response.json(body, { status: 201 })));
  await expect(generateSkill({ task_description: "整理一份摘要" })).rejects.toThrow(
    "Invalid generate response",
  );
});

test.each([401, 409, 422, 429, 500, 502, 503])(
  "generation preserves HTTP %i for outcome handling",
  async (status) => {
    vi.stubGlobal("fetch", () =>
      Promise.resolve(Response.json({ error: "request failed" }, { status })),
    );
    await expect(generateSkill({ task_description: "整理一份摘要" })).rejects.toMatchObject({
      status,
      message: "request failed",
    } satisfies Partial<ApiError>);
  },
);

test("generation preserves a connection failure for outcome handling", async () => {
  const failure = new TypeError("connection lost");
  vi.stubGlobal("fetch", () => Promise.reject(failure));
  await expect(generateSkill({ task_description: "整理一份摘要" })).rejects.toBe(failure);
});

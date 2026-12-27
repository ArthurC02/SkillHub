import { afterEach, expect, test, vi } from "vitest";
import { ApiError, isWriteResultUnknown } from "../../core/api/client";
import { DOWNLOADS, SKILL, VERSION } from "../../testing/fixtures/platform";
import { createDownloadArtifact } from "./packaging.service";

const valid = { ...DOWNLOADS.downloads[0], duplicate: false };
afterEach(() => vi.restoreAllMocks());

function reply(body: unknown) {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(JSON.stringify(body), { status: 201 }),
  );
}

test("receipt UUIDs are matched without case and linked using canonical identifiers", async () => {
  reply({
    ...valid,
    artifact_id: "CCCCCCCC-CCCC-4CCC-8CCC-CCCCCCCCCCCC",
    skill_id: "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA",
    skill_version_id: "BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB",
  });
  await expect(
    createDownloadArtifact(
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      "standard",
      false,
    ),
  ).resolves.toMatchObject({
    artifact_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    skill_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    skill_version_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  });
});

test.each([
  ["available", true],
  ["quarantined", false],
  ["rejected", false],
] as const)(
  "a complete %s acknowledgement retains the server's availability",
  async (status, servable) => {
    const response = { ...valid, status, servable };
    reply(response);
    await expect(createDownloadArtifact(SKILL, VERSION, "standard", false)).resolves.toEqual(
      response,
    );
    expect(fetch).toHaveBeenCalledTimes(1);
    const [path, init] = vi.mocked(fetch).mock.calls[0];
    expect(path).toBe(`/skills/${SKILL}/versions/${VERSION}/packaging`);
    expect(JSON.parse(String(init?.body))).toEqual({
      target: "standard",
      include_test_cases: false,
    });
  },
);

test.each([
  ["null", null],
  ["missing receipt", {}],
  ["invalid artifact identity", { ...valid, artifact_id: "../content" }],
  ["another skill", { ...valid, skill_id: "11111111-1111-1111-1111-000000000000" }],
  ["another version", { ...valid, skill_version_id: "11111111-1111-1111-1111-000000000000" }],
  ["another target", { ...valid, target: "claude-code" }],
  ["another inclusion choice", { ...valid, includes_test_cases: true }],
  ["missing availability", { ...valid, servable: undefined }],
  ["string availability", { ...valid, servable: "true" }],
  ["missing duplicate verdict", { ...valid, duplicate: undefined }],
  ["unknown scan status", { ...valid, status: "other" }],
  ["missing availability reason", { ...valid, serve_state: null }],
  ["invalid version fact", { ...valid, version_state: { value: "current", label: {} } }],
  ["invalid file name", { ...valid, file_name: {} }],
  ["negative size", { ...valid, size_bytes: -1 }],
  ["fractional count", { ...valid, download_count: 0.5 }],
  ["invalid retention timestamp", { ...valid, expires_at: "unknown" }],
  ["invalid optional version", { ...valid, version_number: {} }],
  ["invalid optional profile", { ...valid, profile_version: {} }],
  ["unexpected plugin", { ...valid, plugin: {} }],
])("%s cannot silently complete or supply a download", async (_name, response) => {
  reply(response);
  const error = await createDownloadArtifact(SKILL, VERSION, "standard", false).catch(
    (error: unknown) => error,
  );
  expect(error).toBeInstanceOf(Error);
  expect(isWriteResultUnknown(error)).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(1);
});

test("a definite refusal stays a refusal rather than an unconfirmed result", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(JSON.stringify({ error: "refused" }), { status: 422 }),
  );
  const error = await createDownloadArtifact(SKILL, VERSION, "standard", false).catch(
    (error: unknown) => error,
  );
  expect(error).toBeInstanceOf(ApiError);
  expect(isWriteResultUnknown(error)).toBe(false);
  expect(fetch).toHaveBeenCalledTimes(1);
});

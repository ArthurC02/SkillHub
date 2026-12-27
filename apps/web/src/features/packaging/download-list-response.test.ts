import { afterEach, expect, test, vi } from "vitest";
import { DOWNLOADS, PLUGIN_DOWNLOAD_ARTIFACT } from "../../testing/fixtures/platform";
import { getDownloads } from "./packaging.service";

const artifact = DOWNLOADS.downloads[0];

afterEach(() => vi.unstubAllGlobals());

function reply(body: unknown) {
  const fetch = vi.fn(() => Promise.resolve(Response.json(body)));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

test.each([
  ["an empty list", { downloads: [] }],
  ["current and unavailable packages", DOWNLOADS],
  ["a Plugin", { downloads: [PLUGIN_DOWNLOAD_ARTIFACT] }],
  ["mixed package kinds", { downloads: [artifact, PLUGIN_DOWNLOAD_ARTIFACT] }],
  ["an unfamiliar target", { downloads: [{ ...artifact, target: "future-target" }] }],
  ["a prototype-named target", { downloads: [{ ...artifact, target: "constructor" }] }],
  [
    "an unfamiliar availability",
    {
      downloads: [
        {
          ...artifact,
          servable: false,
          serve_state: { value: "new-state", label: "暫停提供", note: "稍後重讀。" },
        },
      ],
    },
  ],
  ["only the source Skill", { downloads: [{ ...artifact, skill_version_id: undefined }] }],
])("download lists preserve %s without inventing availability", async (_name, body) => {
  const fetch = reply(body);
  await expect(getDownloads()).resolves.toEqual(body);
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledWith(
    "/downloads",
    expect.objectContaining({ credentials: "include" }),
  );
});

test.each([
  ["a null body", null],
  ["a missing list", {}],
  ["an object list", { downloads: {} }],
  ["a null artifact", { downloads: [null] }],
  ["an incomplete artifact", { downloads: [{}] }],
  ["an invalid identifier", { downloads: [{ ...artifact, artifact_id: "../content" }] }],
  ["an invalid source identifier", { downloads: [{ ...artifact, skill_id: {} }] }],
  ["an invalid version identifier", { downloads: [{ ...artifact, skill_version_id: {} }] }],
  ["an unreadable target", { downloads: [{ ...artifact, target: {} }] }],
  ["an empty target", { downloads: [{ ...artifact, target: " " }] }],
  ["a missing inclusion choice", { downloads: [{ ...artifact, includes_test_cases: undefined }] }],
  ["an unreadable filename", { downloads: [{ ...artifact, file_name: {} }] }],
  ["a missing content hash", { downloads: [{ ...artifact, content_hash: undefined }] }],
  ["a missing manifest hash", { downloads: [{ ...artifact, manifest_hash: undefined }] }],
  ["a negative size", { downloads: [{ ...artifact, size_bytes: -1 }] }],
  ["a fractional count", { downloads: [{ ...artifact, download_count: 0.5 }] }],
  ["a missing availability", { downloads: [{ ...artifact, servable: undefined }] }],
  ["an unknown scan status", { downloads: [{ ...artifact, status: "other" }] }],
  ["a missing availability reason", { downloads: [{ ...artifact, serve_state: undefined }] }],
  [
    "an unreadable version label",
    { downloads: [{ ...artifact, version_state: { value: "current", label: {}, note: "" } }] },
  ],
  ["an unreadable expiry", { downloads: [{ ...artifact, expires_at: "not-a-date" }] }],
  ["an unreadable creation time", { downloads: [{ ...artifact, created_at: "not-a-date" }] }],
  ["an invalid version number", { downloads: [{ ...artifact, version_number: 0 }] }],
  ["an invalid profile", { downloads: [{ ...artifact, profile_version: {} }] }],
  ["a null Plugin", { downloads: [{ ...PLUGIN_DOWNLOAD_ARTIFACT, plugin: null }] }],
  [
    "an unreadable Plugin name",
    {
      downloads: [
        { ...PLUGIN_DOWNLOAD_ARTIFACT, plugin: { ...PLUGIN_DOWNLOAD_ARTIFACT.plugin, name: {} } },
      ],
    },
  ],
  [
    "missing Plugin members",
    {
      downloads: [
        {
          ...PLUGIN_DOWNLOAD_ARTIFACT,
          plugin: { ...PLUGIN_DOWNLOAD_ARTIFACT.plugin, members: undefined },
        },
      ],
    },
  ],
  [
    "a null Plugin member",
    {
      downloads: [
        {
          ...PLUGIN_DOWNLOAD_ARTIFACT,
          plugin: { ...PLUGIN_DOWNLOAD_ARTIFACT.plugin, members: [null] },
        },
      ],
    },
  ],
  [
    "an invalid Plugin member",
    {
      downloads: [
        {
          ...PLUGIN_DOWNLOAD_ARTIFACT,
          plugin: { ...PLUGIN_DOWNLOAD_ARTIFACT.plugin, members: [{ skill_id: "invalid" }] },
        },
      ],
    },
  ],
  ["a mixed readable and unreadable list", { downloads: [artifact, null] }],
])("download lists reject %s rather than showing partial evidence", async (_name, body) => {
  reply(body);
  await expect(getDownloads()).rejects.toThrow("Invalid downloads response");
});

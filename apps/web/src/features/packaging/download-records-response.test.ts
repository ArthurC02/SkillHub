import { afterEach, expect, test, vi } from "vitest";
import { getDownloadRecords } from "./packaging.service";
import { ARTIFACT } from "../../testing/fixtures/platform";

const record = { downloaded_at: "2026-08-17T09:00:00Z", actor: "tester" };

afterEach(() => vi.unstubAllGlobals());

function reply(body: unknown) {
  const fetch = vi.fn(() => Promise.resolve(Response.json(body)));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

test.each([
  ["no downloads", { records: [] }],
  ["a named downloader", { records: [record] }],
  ["a removed account", { records: [{ ...record, actor: "deleted user" }] }],
  ["an empty display name", { records: [{ ...record, actor: "" }] }],
])("download history preserves %s", async (_label, body) => {
  const fetch = reply(body);
  await expect(getDownloadRecords(ARTIFACT)).resolves.toEqual(body);
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledWith(
    `/downloads/${ARTIFACT}/records`,
    expect.objectContaining({ credentials: "include" }),
  );
});

test.each([
  ["a null body", null],
  ["a missing list", {}],
  ["an object list", { records: {} }],
  ["a null entry", { records: [null] }],
  ["a missing downloader", { records: [{ downloaded_at: record.downloaded_at }] }],
  ["an object downloader", { records: [{ ...record, actor: {} }] }],
  ["a missing time", { records: [{ actor: record.actor }] }],
  ["an unreadable time", { records: [{ ...record, downloaded_at: "not-a-date" }] }],
  ["a numeric time", { records: [{ ...record, downloaded_at: 123 }] }],
  ["a mixed list", { records: [record, { ...record, actor: null }] }],
])("download history rejects %s instead of supplying evidence", async (_label, body) => {
  reply(body);
  await expect(getDownloadRecords(ARTIFACT)).rejects.toThrow("Invalid download records response");
});

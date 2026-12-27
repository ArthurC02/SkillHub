import { afterEach, expect, test, vi } from "vitest";
import { cancelRun } from "./runs.service";

const runId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

afterEach(() => vi.unstubAllGlobals());

function reply(body: unknown) {
  const fetch = vi.fn(() => Promise.resolve(Response.json(body, { status: 202 })));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

test.each([
  ["a request without a note", { run_id: runId }],
  ["an empty optional note", { run_id: runId, note: "" }],
  [
    "a note from the platform",
    {
      run_id: runId,
      note: "已送出取消要求；在工作負載真的停下來之前，這個 Run 會維持目前的狀態。",
    },
  ],
  ["the same identity with different case", { run_id: runId.toUpperCase() }],
])("a cancellation receipt preserves %s", async (_name, body) => {
  const fetch = reply(body);
  await expect(cancelRun(runId)).resolves.toEqual(body);
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    `/runs/${runId}/cancel`,
    expect.objectContaining({ method: "POST", credentials: "include" }),
  );
});

test.each([
  ["a null receipt", null],
  ["a missing identity", {}],
  ["a non-string identity", { run_id: 123 }],
  ["another Run", { run_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" }],
  ["an unreadable note", { run_id: runId, note: {} }],
])("%s cannot confirm cancellation of the requested Run", async (_name, body) => {
  reply(body);
  await expect(cancelRun(runId)).rejects.toThrow("Invalid cancellation response");
});

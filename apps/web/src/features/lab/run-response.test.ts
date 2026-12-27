import { afterEach, expect, test, vi } from "vitest";
import { apiFetch } from "../../core/api/client";
import { confirmPreflight, startRun } from "./lab.service";
import { RUN } from "../../testing/fixtures/platform";

vi.mock("../../core/api/client", async (original) => ({
  ...(await original<typeof import("../../core/api/client")>()),
  apiFetch: vi.fn(),
}));
afterEach(() => vi.resetAllMocks());

const receipt = { run_id: RUN, status: "queued", provider: "unassigned" };

test("a complete Run receipt retains the permanent result identifier", async () => {
  vi.mocked(apiFetch).mockResolvedValue(receipt);
  await expect(startRun("skill", "version", "test-case", "hash")).resolves.toEqual({
    run_id: RUN,
    status: "queued",
    provider: "unassigned",
  });
});

test.each([
  ["null", null],
  ["empty", {}],
  ["blank identifier", { ...receipt, run_id: " " }],
  ["invalid permanent identifier", { ...receipt, run_id: "run-1" }],
  ["missing provider", { ...receipt, provider: undefined }],
  ["missing status", { ...receipt, status: undefined }],
  ["numeric identifier", { ...receipt, run_id: 1 }],
])("a %s response cannot acknowledge a Run", async (_name, response) => {
  vi.mocked(apiFetch).mockResolvedValue(response);
  await expect(startRun("skill", "version", "test-case", "hash")).rejects.toThrow(
    "Invalid run response",
  );
});

test("a Run receipt canonicalizes its permanent identifier", async () => {
  vi.mocked(apiFetch).mockResolvedValue({ ...receipt, run_id: RUN.toUpperCase() });
  await expect(startRun("skill", "version", "test-case", "hash")).resolves.toEqual(receipt);
});

test("a confirmation acknowledges the permission summary that was submitted", async () => {
  const response = {
    confirmed: true,
    summary_hash: "submitted-hash",
    confirmed_at: "2026-11-03T10:00:00Z",
  };
  vi.mocked(apiFetch).mockResolvedValue(response);
  await expect(
    confirmPreflight("skill", "version", "test-case", "submitted-hash"),
  ).resolves.toEqual(response);
});

test.each([
  ["null", null],
  ["empty", {}],
  ["unconfirmed", { confirmed: false, summary_hash: "submitted-hash" }],
  ["textual confirmation", { confirmed: "true", summary_hash: "submitted-hash" }],
  ["missing summary", { confirmed: true }],
  ["another summary", { confirmed: true, summary_hash: "another-hash" }],
  ["blank summary", { confirmed: true, summary_hash: "" }],
])(
  "%s confirmation cannot acknowledge the submitted permission summary",
  async (_name, response) => {
    vi.mocked(apiFetch).mockResolvedValue(response);
    await expect(
      confirmPreflight("skill", "version", "test-case", "submitted-hash"),
    ).rejects.toThrow("Invalid preflight confirmation response");
  },
);

test("an empty requested summary cannot be acknowledged by an empty confirmation", async () => {
  vi.mocked(apiFetch).mockResolvedValue({ confirmed: true, summary_hash: "" });
  await expect(confirmPreflight("skill", "version", "test-case", "")).rejects.toThrow(
    "Invalid preflight confirmation response",
  );
});

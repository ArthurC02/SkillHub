import { StrictMode, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { onlineManager, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { queryClient } from "../../../core/api/queryClient";
import { queryKeys } from "../../../core/api/queryKeys";
import { DatasetUpload } from "./DatasetUpload.page";
import { pollUntil } from "../../../testing/poll";
import { ME } from "../../../testing/fixtures/platform";

const TEST_CASE = "11111111-1111-4111-8111-111111111111";
const SKILL = "22222222-2222-4222-8222-222222222222";
const VERSION = "33333333-3333-4333-8333-333333333333";

let container: HTMLDivElement;
let root: Root;
let calls: string[];

beforeEach(() => {
  queryClient.clear();
  onlineManager.setOnline(true);
  calls = [];
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container.remove();
  vi.unstubAllGlobals();
  onlineManager.setOnline(true);
});

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children }: { to: string; children?: unknown }) => (
    <a href={to}>{children as never}</a>
  ),
  useParams: () => ({ testCaseId: TEST_CASE }),
  useSearch: () => ({ version: VERSION }),
}));

function platform(
  totalBytes: number,
  fileCount: number,
  fault?: { path: string; active: boolean; testCaseName: string },
) {
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const path = String(input).replace(/^https?:\/\/[^/]+/, "");
    calls.push(`${init?.method ?? "GET"} ${path}`);
    if (fault?.active && path === fault.path) {
      fault.active = false;
      return json({ error: "temporary read failure" }, 503);
    }
    if (path === "/me") return json(ME);
    if (path === "/test-cases/limits") {
      return json({
        max_file_bytes: 1_000_000,
        max_test_case_bytes: 10_000,
        max_files_per_test_case: 3,
        retention_days: 7,
        allowed_kinds: ["csv"],
        note: "",
      });
    }
    if (path === `/test-cases/${TEST_CASE}`) {
      return json({
        test_case_id: TEST_CASE,
        skill_id: SKILL,
        name: fault?.testCaseName ?? "預算邊界",
        user_prompt: "處理資料",
        acceptance_criteria: [],
        simulated_user_facts: [],
        created_at: "2026-08-01T00:00:00Z",
        updated_at: "2026-08-01T00:00:00Z",
      });
    }
    if (path === `/test-cases/${TEST_CASE}/datasets` && init?.method === "POST") {
      return json({
        dataset_id: "uploaded-dataset",
        file_name: "rows.csv",
        size_bytes: 400,
        content_type: "text/csv",
        content_hash: "a".repeat(64),
        expires_at: "2026-11-15T00:00:00Z",
      });
    }
    if (path === `/test-cases/${TEST_CASE}/datasets`) {
      return json({
        datasets: Array.from({ length: fileCount }, (_, i) => ({
          dataset_id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
          file_name: `old${i}.csv`,
          size_bytes: totalBytes / Math.max(fileCount, 1),
          content_type: "text/csv",
          content_hash: "a".repeat(64),
          expires_at: "2026-11-15T00:00:00Z",
        })),
        total_bytes: totalBytes,
      });
    }
    return json({});
  });
}

function json(body: unknown, status = 200) {
  return Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  );
}

async function renderPage() {
  await act(async () => {
    root = createRoot(container);
    root.render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <DatasetUpload />
        </QueryClientProvider>
      </StrictMode>,
    );
  });
  await pollUntil(
    () => queryClient.isFetching() === 0 && (container.textContent ?? "").includes("已經用掉"),
    () => container.textContent,
    2_000,
  );
}

async function chooseAndUpload(size: number) {
  const input = container.querySelector<HTMLInputElement>("input[type=file]");
  if (!input) throw new Error("the page never rendered a file input");
  const file = new File([new Uint8Array(size)], "rows.csv", { type: "text/csv" });
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  const button = Array.from(container.querySelectorAll("button")).find((b) =>
    (b.textContent ?? "").includes("上傳"),
  );
  if (!button) throw new Error("the page never rendered an upload button");
  await act(async () => button.click());
}

test("a cached test case read error waits while its offline retry is paused", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const path = `/test-cases/${TEST_CASE}`;
  const fault = { path, active: false, testCaseName: "initial dataset case" };
  platform(0, 0, fault);
  await renderPage();
  await pollUntil(
    () =>
      queryClient.getQueryState(queryKeys.testCases.detail(TEST_CASE))?.status === "success" &&
      container.textContent?.includes("initial dataset case") === true,
    () => container.textContent,
    2_000,
  );
  const readsBeforeError = calls.filter((call) => call === `GET ${path}`).length;
  expect(readsBeforeError).toBeGreaterThan(0);

  fault.active = true;
  await act(async () =>
    queryClient.refetchQueries({ queryKey: queryKeys.testCases.detail(TEST_CASE) }),
  );
  await pollUntil(
    () => queryClient.getQueryState(queryKeys.testCases.detail(TEST_CASE))?.status === "error",
    () => container.textContent,
    2_000,
  );
  expect(queryClient.getQueryState(queryKeys.testCases.detail(TEST_CASE))?.data).toBeDefined();
  const readsAfterError = calls.filter((call) => call === `GET ${path}`).length;

  await act(async () => onlineManager.setOnline(false));
  await act(async () =>
    queryClient.refetchQueries({ queryKey: queryKeys.testCases.detail(TEST_CASE) }),
  );
  const waiting = "等待連線以重新讀取測試題；恢復連線後會繼續讀取。";
  await pollUntil(
    () =>
      queryClient.getQueryState(queryKeys.testCases.detail(TEST_CASE))?.fetchStatus === "paused" &&
      container.textContent?.includes(waiting) === true,
    () =>
      `${JSON.stringify(queryClient.getQueryState(queryKeys.testCases.detail(TEST_CASE)))}; ${container.textContent}`,
    2_000,
  );
  expect(container.textContent).toContain("暫時無法讀取測試題");
  expect(container.querySelector(".loading-skeleton")).toBeNull();
  expect(calls.filter((call) => call === `GET ${path}`)).toHaveLength(readsAfterError);
  expect(calls.every((call) => call.startsWith("GET "))).toBe(true);

  fault.testCaseName = "recovered dataset case";
  await act(async () => onlineManager.setOnline(true));
  await pollUntil(
    () =>
      queryClient.getQueryState(queryKeys.testCases.detail(TEST_CASE))?.status === "success" &&
      container.textContent?.includes("recovered dataset case") === true &&
      !container.textContent?.includes(waiting),
    () => container.textContent,
    2_000,
  );
  expect(calls.filter((call) => call === `GET ${path}`).length).toBeGreaterThan(readsAfterError);
  expect(calls.every((call) => call.startsWith("GET "))).toBe(true);
});

test("a file that cannot fit is refused without the bytes ever leaving the browser", async () => {
  platform(9_500, 1);
  await renderPage();
  calls.length = 0;

  await chooseAndUpload(1_000);

  expect(
    calls.filter((c) => c.startsWith("POST")),
    "the page already knew it would not fit; sending it spends the user's upload for nothing",
  ).toEqual([]);
  expect(container.textContent ?? "").toContain("還剩 500 B 可用");
});

test("a file that fits is still sent", async () => {
  platform(9_500, 1);
  await renderPage();
  calls.length = 0;

  await chooseAndUpload(400);

  expect(calls.filter((c) => c.startsWith("POST"))).toEqual([
    `POST /test-cases/${TEST_CASE}/datasets`,
  ]);
});

test("a successful upload is announced as a named status", async () => {
  platform(0, 0);
  await renderPage();

  await chooseAndUpload(400);

  const status = container.querySelector('[role="status"][aria-label="上傳完成"]');
  expect(status?.textContent).toContain("已上傳 rows.csv");
});

test("the page shows what is left before anything is chosen", async () => {
  platform(9_500, 1);
  await renderPage();

  expect(container.textContent ?? "").toContain("還可以再上傳 2 個檔案");
});

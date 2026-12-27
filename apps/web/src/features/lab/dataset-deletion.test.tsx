import { StrictMode, act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { DatasetSection } from "./test-cases/components/DatasetSection";
import { deleteDataset } from "./testcases.service";
import { DEFAULT_WAIT_MS, pollUntil } from "../../testing/poll";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/upload">{children}</a>,
}));

const TEST_CASE = "33333333-3333-4333-8333-333333333333";
const DATASET = "ab12cd34-ef56-4789-8abc-0123456789ab";
const row = {
  dataset_id: DATASET,
  file_name: "records.csv",
  content_type: "text/csv",
  content_hash: "a".repeat(64),
  size_bytes: 10,
  expires_at: "2026-12-01T00:00:00Z",
};
const receipt = {
  deleted: true,
  dataset_id: DATASET,
  note: "檔案已移除；過去 Run 的快照仍保留它的檔名與內容雜湊，那些 Run 仍可追溯。",
};
let container: HTMLDivElement;
let root: Root;
let client: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  client.clear();
  container.remove();
  vi.unstubAllGlobals();
});

function json(body: unknown, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), { status }));
}

function waitFor(done: () => boolean) {
  return pollUntil(done, () => container.textContent, DEFAULT_WAIT_MS);
}

function button(label: string) {
  const match = Array.from(container.querySelectorAll("button")).find(
    (item) => item.textContent === label,
  );
  expect(match).toBeDefined();
  return match!;
}

async function render() {
  await act(async () => {
    root = createRoot(container);
    root.render(
      <StrictMode>
        <QueryClientProvider client={client}>
          <button type="button">其他操作</button>
          <DatasetSection testCaseId={TEST_CASE} />
        </QueryClientProvider>
      </StrictMode>,
    );
  });
  await waitFor(() => container.querySelector(".file-tree li") !== null);
}

async function ask() {
  await act(async () => button("刪除這個檔案").click());
  expect(container.querySelector(".confirm-scope")?.textContent).toContain("records.csv");
  expect(document.activeElement).toBe(button("確認刪除這個檔案"));
}

test.each([
  ["null", null],
  ["array", [receipt]],
  ["negative deletion", { ...receipt, deleted: false }],
  ["untyped deletion", { ...receipt, deleted: "true" }],
  ["different identity", { ...receipt, dataset_id: "ab12cd34-ef56-4789-8abc-0123456789ac" }],
  ["missing identity", { deleted: true, note: receipt.note }],
  ["missing scope", { deleted: true, dataset_id: DATASET }],
  ["untyped scope", { ...receipt, note: 1 }],
])("a %s dataset deletion receipt cannot confirm success", async (_, body) => {
  vi.stubGlobal("fetch", () => json(body));
  await expect(deleteDataset(TEST_CASE, DATASET)).rejects.toThrow(
    "Invalid dataset deletion response",
  );
});

test("a dataset deletion receipt accepts case-equivalent identity and extension fields", async () => {
  const body = { ...receipt, dataset_id: DATASET.toUpperCase(), extension: "retained" };
  const fetch = vi.fn(() => json(body));
  vi.stubGlobal("fetch", fetch);
  await expect(deleteDataset(TEST_CASE, DATASET)).resolves.toEqual(body);
  expect(fetch.mock.calls[0]).toEqual([
    `/test-cases/${TEST_CASE}/datasets/${DATASET}`,
    expect.objectContaining({ method: "DELETE" }),
  ]);
});

test("confirmed dataset deletion names the file, keeps history scope and focuses the result", async () => {
  let deleted = false;
  const writes: string[] = [];
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    if (init?.method === "DELETE") {
      writes.push(input);
      deleted = true;
      return json(receipt);
    }
    return json({ datasets: deleted ? [] : [row], total_bytes: deleted ? 0 : 10 });
  });
  await render();
  await ask();
  expect(writes).toEqual([]);
  expect(container.querySelector(".confirm-scope")?.textContent).toContain(
    "實際儲存清理由平台處理",
  );
  expect(container.querySelector(".confirm-scope")?.textContent).not.toContain(
    "儲存的位元組會被移除",
  );
  await act(async () => button("確認刪除這個檔案").click());
  await waitFor(() => container.querySelector(".file-tree li") === null);
  await waitFor(() => container.querySelector('[aria-label="刪除檔案結果"]') !== null);
  const result = container.querySelector('[aria-label="刪除檔案結果"]');
  expect(result?.textContent).toContain("已刪除「records.csv」");
  expect(result?.textContent).toContain("快照與歷史試跑紀錄保留");
  expect(document.activeElement).toBe(result);
  expect(container.textContent).toContain("目前沒有可用的檔案。");
  expect(container.textContent).not.toContain("還沒有上傳任何檔案");
  expect(writes).toEqual([`/test-cases/${TEST_CASE}/datasets/${DATASET}`]);
});

test.each([
  { name: "server failure after commit", committed: true, network: false, malformed: false },
  { name: "server failure before commit", committed: false, network: false, malformed: false },
  { name: "network failure after commit", committed: true, network: true, malformed: false },
  { name: "malformed success after commit", committed: true, network: false, malformed: true },
])(
  "an unconfirmed dataset $name rereads its owner without automatic retry",
  async ({ committed, network, malformed }) => {
    let deleted = false;
    let reads = 0;
    let writes = 0;
    vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
      if (init?.method === "DELETE") {
        writes++;
        deleted = committed;
        if (network) return Promise.reject(new TypeError("connection lost"));
        return malformed
          ? json({ ...receipt, deleted: false })
          : json({ error: "internal error" }, 503);
      }
      expect(input).toBe(`/test-cases/${TEST_CASE}/datasets`);
      reads++;
      return json({ datasets: deleted ? [] : [row], total_bytes: deleted ? 0 : 10 });
    });
    await render();
    await ask();
    await act(async () => button("確認刪除這個檔案").click());
    await waitFor(() => container.querySelector('[aria-label="刪除檔案結果"]') !== null);
    expect(reads).toBe(2);
    expect(writes).toBe(1);
    const result = container.querySelector('[aria-label="刪除檔案結果"]');
    expect(result?.textContent).toContain("「records.csv」的刪除結果尚未確認");
    expect(result?.textContent).not.toContain("已刪除");
    expect(document.activeElement).toBe(result);
    expect(container.querySelectorAll(".file-tree li")).toHaveLength(committed ? 0 : 1);
  },
);

test("dataset deletion preserves moved focus and clears a rejected result when asked again", async () => {
  let finish!: (value: Response) => void;
  const held = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  let writes = 0;
  let reads = 0;
  vi.stubGlobal("fetch", (_input: string, init?: RequestInit) => {
    if (init?.method === "DELETE") {
      writes++;
      return held;
    }
    reads++;
    return json({ datasets: [row], total_bytes: 10 });
  });
  await render();
  await ask();
  await act(async () => button("確認刪除這個檔案").click());
  await waitFor(() => writes === 1);
  const other = button("其他操作");
  await act(async () => other.focus());
  await act(async () =>
    finish(new Response(JSON.stringify({ error: "無法刪除這個檔案" }), { status: 403 })),
  );
  await waitFor(() => container.textContent?.includes("無法刪除這個檔案") === true);
  expect(container.querySelector('[aria-label="刪除檔案結果"]')?.textContent).toContain(
    "檔案：records.csv",
  );
  expect(reads).toBe(1);
  expect(document.activeElement).toBe(other);
  await act(async () => button("取消").click());
  await ask();
  expect(container.querySelector('[aria-label="刪除檔案結果"]')).toBeNull();
  expect(writes).toBe(1);
});

test("an unreadable dataset reread preserves uncertainty and permits a deliberate retry after recovery", async () => {
  let failRead = false;
  let deleted = false;
  let writes = 0;
  vi.stubGlobal("fetch", (_input: string, init?: RequestInit) => {
    if (init?.method === "DELETE") {
      writes++;
      if (writes === 1) {
        failRead = true;
        return json({ error: "internal error" }, 503);
      }
      deleted = true;
      return json(receipt);
    }
    return failRead
      ? json({ error: "unavailable" }, 503)
      : json({ datasets: deleted ? [] : [row], total_bytes: deleted ? 0 : 10 });
  });
  await render();
  await ask();
  await act(async () => button("確認刪除這個檔案").click());
  await waitFor(() => container.querySelector('[aria-label="刪除檔案結果"]') !== null);
  expect(container.textContent).toContain("刪除結果尚未確認");
  expect(container.textContent).toContain("暫時無法讀取檔案清單");
  expect(container.querySelectorAll(".file-tree li")).toHaveLength(0);
  expect(container.textContent).not.toContain("目前沒有可用的檔案");
  expect(writes).toBe(1);
  failRead = false;
  await act(async () => button("再試一次").click());
  await waitFor(() => container.querySelector(".file-tree li") !== null);
  await ask();
  expect(container.querySelector('[aria-label="刪除檔案結果"]')).toBeNull();
  expect(writes).toBe(1);
  await act(async () => button("確認刪除這個檔案").click());
  await waitFor(() => container.textContent?.includes("已刪除「records.csv」") === true);
  expect(writes).toBe(2);
  expect(container.querySelectorAll(".file-tree li")).toHaveLength(0);
});

test("a confirmed dataset deletion stays confirmed when its list reread fails", async () => {
  let deleted = false;
  let failRead = true;
  vi.stubGlobal("fetch", (_input: string, init?: RequestInit) => {
    if (init?.method === "DELETE") {
      deleted = true;
      return json(receipt);
    }
    if (deleted && failRead) return json({ error: "unavailable" }, 503);
    return json({ datasets: deleted ? [] : [row], total_bytes: deleted ? 0 : 10 });
  });
  await render();
  await ask();
  await act(async () => button("確認刪除這個檔案").click());
  await waitFor(() => container.querySelector('[aria-label="刪除檔案結果"]') !== null);
  expect(container.textContent).toContain("已刪除「records.csv」");
  expect(container.textContent).toContain("暫時無法讀取檔案清單");
  expect(container.textContent).not.toContain("刪除結果尚未確認");
  expect(container.textContent).not.toContain("目前沒有可用的檔案");
  failRead = false;
  await act(async () => button("再試一次").click());
  await waitFor(() => container.textContent?.includes("目前沒有可用的檔案") === true);
  expect(container.textContent).toContain("已刪除「records.csv」");
});

import { StrictMode, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import App from "../../app/App";
import { queryClient } from "../../core/api/queryClient";
import { router } from "../../app/router";
import { DEFAULT_WAIT_MS, pollUntil } from "../../testing/poll";
import { preloadEveryPage } from "../../testing/pages";
import { platformResponse } from "../../testing/fixtures/platform";

beforeAll(preloadEveryPage);

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  queryClient.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const TEST_CASE = "33333333-3333-3333-3333-333333333333";
const OTHER = "44444444-4444-4444-4444-444444444444";
const SKILL = "11111111-1111-1111-1111-111111111111";
const VERSION = "22222222-2222-2222-2222-222222222222";

function testCase(id = TEST_CASE) {
  return {
    test_case_id: id,
    skill_id: SKILL,
    name: id === TEST_CASE ? "去重複列" : "另一個情境",
    user_prompt: "整理這份資料",
    acceptance_criteria: [],
    simulated_user_facts: [],
    created_at: "2026-08-01T00:00:00Z",
    updated_at: "2026-08-01T00:00:00Z",
  };
}

const LIMITS = {
  max_file_bytes: 25 << 20,
  max_test_case_bytes: 100 << 20,
  max_files_per_test_case: 20,
  retention_days: 90,
  allowed_kinds: [
    "文字檔（.txt .md .csv .tsv .json .jsonl .xml .yaml .yml）",
    "文件（.pdf .docx .xlsx .pptx）",
  ],
  note: "檔案類型看內容判斷，不看副檔名；上傳的檔案只有這個測試題的試跑讀得到，到保存期限或你刪除時就會刪掉。",
};

function stubPlatform(limitsStatus = 200) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", (input: string) => {
    const url = String(input);
    calls.push(url);
    if (url.endsWith("/me"))
      return Promise.resolve(new Response(JSON.stringify(platformResponse("/me").body)));
    if (url.includes("/test-cases/limits")) {
      return Promise.resolve(
        new Response(limitsStatus === 200 ? JSON.stringify(LIMITS) : `{"error":"nope"}`, {
          status: limitsStatus,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    if (url.includes(`/test-cases/${TEST_CASE}/datasets`)) {
      return Promise.resolve(
        new Response(JSON.stringify({ datasets: [], total_bytes: 0 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    if (url.endsWith(`/test-cases/${TEST_CASE}`)) {
      return Promise.resolve(
        new Response(JSON.stringify(testCase()), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    return Promise.resolve(new Response(`{"error":"not found"}`, { status: 404 }));
  });
  return calls;
}

async function renderUpload() {
  window.history.pushState({}, "", `/lab/test-cases/${TEST_CASE}/datasets?version=${VERSION}`);
  await act(async () => {
    root = createRoot(container);
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
  });
  await act(async () => {
    await router.navigate({
      to: "/lab/test-cases/$testCaseId/datasets",
      params: { testCaseId: TEST_CASE },
      search: { version: VERSION },
    });
  });
  await waitFor(
    () =>
      container.querySelector("footer") !== null &&
      container.querySelector("[data-loading]") === null,
  );
}

test("the Dataset workspace keeps its 測試題, 小工具 and immutable Version context", async () => {
  stubPlatform();
  await renderUpload();

  expect(container.querySelector("h1")?.textContent).toBe("去重複列 的 Dataset");
  expect(container.querySelector(`a[href="/skills/${SKILL}"]`)?.textContent).toContain("總覽");
  expect(
    container.querySelector(`a[href="/skills/${SKILL}/versions/${VERSION}"]`)?.textContent,
  ).toContain("版本與發佈");
  expect(
    Array.from(
      container.querySelectorAll(`a[href="/lab/test-cases/${TEST_CASE}?version=${VERSION}"]`),
      (link) => link.textContent,
    ),
  ).toContain("回到這個測試題");
});

test("02:TEST-002 the upload rules are on screen before anything is uploaded", async () => {
  const calls = stubPlatform();
  await renderUpload();

  const text = container.textContent ?? "";
  expect(text).toContain("25 MB");
  expect(text).toContain("100 MB");
  expect(text).toContain("20");
  expect(text).toContain("90");
  expect(text).toContain("資料使用範圍");
  expect(text).toContain("Secrets");
  expect(text).toContain("副檔名");

  expect(calls.some((u) => u.includes("/test-cases/limits"))).toBe(true);
  expect(
    calls.some((u) => u.includes(`/test-cases/${TEST_CASE}/datasets`)),
    "the rules are useless without how much of them is left; a page that cannot say that sends " +
      "uploads it already knows will be refused",
  ).toBe(true);
  expect(text).toContain("還可以再上傳 20 個檔案");
  expect(container.querySelector("input[type=file]")).not.toBeNull();
});

test("02:TEST-002 without the rules no file can be sent", async () => {
  stubPlatform(500);
  await renderUpload();

  expect(container.textContent).toContain("無法讀取上傳規則");
  expect(container.textContent).not.toContain("nope");
  const send = Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent === "上傳",
  );
  expect(send?.disabled, "the upload button stays live while the rules are unknown").toBe(true);
  expect(container.querySelector("#upload-read-why")?.textContent).toBe(
    "目前無法確認上傳規則或已用容量；請先重試讀取。",
  );
});

test.each([401, 503])(
  "an unconfirmed identity with status %s disables dataset uploads",
  async (status) => {
    stubPlatform();
    const fetch = globalThis.fetch;
    vi.stubGlobal("fetch", (input: string, init?: RequestInit) =>
      String(input).endsWith("/me")
        ? Promise.resolve(
            new Response(
              JSON.stringify({
                error: status === 401 ? "not authenticated" : "service unavailable",
              }),
              { status },
            ),
          )
        : fetch(input, init),
    );
    await renderUpload();
    const send = uploadButton();
    expect(send.disabled).toBe(true);
    expect(send.getAttribute("aria-describedby")).toBe("upload-session-why");
    expect(container.querySelector("#upload-session-why")?.textContent).toBe(
      "登入狀態尚未確認；請先在頁首確認，再上傳測試資料。",
    );
    expect(container.querySelector("input[type=file]")).not.toBeNull();
  },
);

test("丙-150(e) a 415 upload failure prints the server's own Chinese sentence", async () => {
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/me"))
      return Promise.resolve(new Response(JSON.stringify(platformResponse("/me").body)));
    if (url.includes("/test-cases/limits")) {
      return Promise.resolve(
        new Response(JSON.stringify(LIMITS), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    if (url.endsWith(`/test-cases/${TEST_CASE}`)) {
      return Promise.resolve(
        new Response(JSON.stringify(testCase()), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    if (url.includes(`/test-cases/${TEST_CASE}/datasets`) && init?.method !== "POST") {
      return Promise.resolve(
        new Response(JSON.stringify({ datasets: [], total_bytes: 0 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    return Promise.resolve(
      new Response(JSON.stringify({ error: "不支援這種檔案類型" }), {
        status: 415,
        headers: { "Content-Type": "application/json" },
      }),
    );
  });
  await renderUpload();

  const input = container.querySelector<HTMLInputElement>("input[type=file]")!;
  const file = new File(["bogus"], "a.exe", { type: "application/octet-stream" });
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  await act(async () => uploadButton().click());
  await waitFor(() => (container.textContent ?? "").includes("不支援這種檔案類型"));

  expect(container.textContent).not.toContain("上傳沒有成功");
});

test("a server upload error reports an unconfirmed outcome", async () => {
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/me"))
      return Promise.resolve(new Response(JSON.stringify(platformResponse("/me").body)));
    if (url.includes("/test-cases/limits")) {
      return Promise.resolve(
        new Response(JSON.stringify(LIMITS), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    if (url.endsWith(`/test-cases/${TEST_CASE}`)) {
      return Promise.resolve(
        new Response(JSON.stringify(testCase()), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    if (url.includes(`/test-cases/${TEST_CASE}/datasets`) && init?.method !== "POST") {
      return Promise.resolve(
        new Response(JSON.stringify({ datasets: [], total_bytes: 0 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    return Promise.resolve(
      new Response(JSON.stringify({ error: "internal error, do not show this" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      }),
    );
  });
  await renderUpload();

  const input = container.querySelector<HTMLInputElement>("input[type=file]")!;
  const file = new File(["bogus"], "a.txt", { type: "text/plain" });
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  await act(async () => uploadButton().click());
  await waitFor(() => container.querySelector('[aria-label="上傳結果"]') !== null);

  expect(container.textContent).toContain("無法確認上傳結果。");
  expect(container.textContent).not.toContain("internal error, do not show this");
});

test("02:TEST-002 changing the 測試題 clears what was uploaded to the previous one", async () => {
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/me"))
      return Promise.resolve(new Response(JSON.stringify(platformResponse("/me").body)));
    if (url.includes("/test-cases/limits")) {
      return Promise.resolve(
        new Response(JSON.stringify(LIMITS), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    if (init?.method === "POST") {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            dataset_id: "d-1",
            file_name: "a.csv",
            size_bytes: 10,
            content_type: "text/csv",
            content_hash: "a".repeat(64),
            expires_at: "2026-11-15T00:00:00Z",
          }),
          {
            status: 201,
            headers: { "Content-Type": "application/json" },
          },
        ),
      );
    }
    const match = url.match(/\/test-cases\/([^/?]+)$/);
    if (match) {
      return Promise.resolve(
        new Response(JSON.stringify(testCase(match[1])), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    if (url.includes("/datasets")) {
      return Promise.resolve(
        new Response(JSON.stringify({ datasets: [], total_bytes: 0 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    return Promise.resolve(new Response(`{"error":"not found"}`, { status: 404 }));
  });
  await renderUpload();

  const input = container.querySelector<HTMLInputElement>("input[type=file]")!;
  const file = new File(["a,b\n"], "a.csv", { type: "text/csv" });
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  await act(async () => uploadButton().click());
  await waitFor(() => (container.textContent ?? "").includes("已上傳 a.csv"));

  Object.defineProperty(input, "files", { value: [], configurable: true });
  await act(async () => uploadButton().click());
  expect(container.textContent).toContain("請先選擇一個檔案");
  expect(container.textContent).toContain("已上傳 a.csv");

  await act(async () => {
    await router.navigate({
      to: "/lab/test-cases/$testCaseId/datasets",
      params: { testCaseId: OTHER },
      search: { version: VERSION },
    });
  });

  expect(container.textContent).not.toContain("已上傳 a.csv");
  expect(container.textContent).not.toContain("請先選擇一個檔案");
});

test("a test case that no longer exists offers the list instead of a retry that cannot succeed", async () => {
  stubPlatform();
  await renderUpload();
  await act(async () => {
    await router.navigate({
      to: "/lab/test-cases/$testCaseId/datasets",
      params: { testCaseId: OTHER },
      search: { version: VERSION },
    });
  });
  await waitFor(() => (container.textContent ?? "").includes("找不到這個測試題"));

  const buttons = Array.from(container.querySelectorAll("button"), (b) => b.textContent);
  expect(buttons).not.toContain("再試一次");
  expect(container.querySelector('main a[href="/lab/test-cases"]')?.textContent).toBe(
    "回到測試題清單",
  );
  expect(container.querySelector(`main a[href^="/lab/test-cases/${OTHER}"]`)).toBeNull();
});

function uploadButton(): HTMLButtonElement {
  return Array.from(container.querySelectorAll("button")).find((b) => b.textContent === "上傳")!;
}

function waitFor(done: () => boolean, timeoutMs = DEFAULT_WAIT_MS) {
  return pollUntil(done, () => container.textContent, timeoutMs);
}

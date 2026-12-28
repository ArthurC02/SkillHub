import { StrictMode, act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { queryClient } from "../../core/api/queryClient";
import { DataPolicy } from "./policy/DataPolicy.page";
import { pollUntil } from "../../testing/poll";
import { json } from "../../testing/http";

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

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children }: { to: string; children?: unknown }) => (
    <a href={to}>{children as never}</a>
  ),
}));

async function render(node: ReactNode, settled: () => boolean) {
  await act(async () => {
    root = createRoot(container);
    root.render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>{node}</QueryClientProvider>
      </StrictMode>,
    );
  });
  await pollUntil(settled, () => container.textContent, 2000);
}

const text = () => container.textContent ?? "";

const EVENTS = [
  {
    name: "search_performed",
    when: "a search is submitted",
    attributes: ["query_length", "query_language"],
    not_recorded: "not one word of the query itself",
  },
];

const KEPT = [
  { class: "dataset", retention_days: 90 },
  { class: "run_output", retention_days: 91 },
  { class: "download_package", retention_days: 30 },
  { class: "trace", retention_days: 92 },
  { class: "audit_event", retention_days: null },
];

const FEEDBACK = {
  what: "由已登入的參與者在 POST /feedback 送出的回報（BETA-003/004/005）",
  collected: ["kind", "message", "page_path", "run_id"],
  free_text:
    "message 是參與者自己寫的自由文字，最多 2000 字，不遮罩、不摘要、不截斷。page_path（最多 512 字元，只收路由、不收查詢字串）與 build_id（最多 64 字元）由網頁自動帶上，但伺服器只檢查格式與長度，所以同樣可能存下任意文字，帳號刪除後也一樣保留",
  page_path: "他當時所在的路由，從不是完整網址：查詢字串可能帶個資，這個管道不收",
  run_id: "他當時看的試跑紀錄（若有），而且只在確認是他自己的試跑紀錄之後",
  on_account_deletion:
    "去識別而不是刪除：workspace_id 與 user_id 設為 NULL，文字保留（產品分析與稽核邊界的範圍複審建立在人們說了什麼之上，帳號刪除不能悄悄撤回已被計入的回報）",
  retention_days: null,
  note: "這個部署沒有設定回報的保存期限（FEEDBACK_RETENTION 未設），所以這些回報會一直保留，直到設定期限並執行 maintenance purge-feedback",
};

test("O11Y-004 an unconfigured deployment says 目前不收集 rather than a proposed number", async () => {
  vi.stubGlobal("fetch", () =>
    json({
      collecting: false,
      retention_days: 0,
      events: EVENTS,
      note: "no free-text column",
      feedback: FEEDBACK,
      kept: KEPT,
    }),
  );
  await render(<DataPolicy />, () => text().includes("目前不收集"));

  expect(text()).toContain("一列都不寫");
  expect(text()).not.toContain("180");
  expect(text()).not.toContain("到期後刪除");
  expect(text()).toContain("search_performed");
  expect(text()).toContain("query_length");
});

test("O11Y-004 a collecting deployment states the window it actually applies", async () => {
  vi.stubGlobal("fetch", () =>
    json({
      collecting: true,
      retention_days: 180,
      events: EVENTS,
      note: "no free-text column",
      feedback: FEEDBACK,
      kept: KEPT,
    }),
  );
  await render(<DataPolicy />, () => text().includes("180"));

  expect(text()).toContain("180 天");
  expect(text()).not.toContain("目前不收集");
  expect(text()).toContain("not one word of the query itself");
});

test("O11Y-004 a failed read is a failed read, never an implied 'nothing is collected'", async () => {
  vi.stubGlobal("fetch", () => json({ error: "boom" }, 500));
  await render(<DataPolicy />, () => text().includes("無法讀取分析事件政策"));

  expect(text()).toContain("讀不到不等於沒有收集");
  expect(text()).not.toContain("目前不收集");
  expect(text()).not.toContain("boom");
});

test("丙-154② the feedback data class is disclosed with the server's own sentences", async () => {
  vi.stubGlobal("fetch", () =>
    json({
      collecting: false,
      retention_days: 0,
      events: EVENTS,
      note: "no free-text column",
      feedback: FEEDBACK,
      kept: KEPT,
    }),
  );
  await render(<DataPolicy />, () => text().includes("回報問題的資料"));

  expect(text()).toContain(FEEDBACK.what);
  for (const column of FEEDBACK.collected) {
    expect(text()).toContain(column);
  }
  expect(text()).toContain(FEEDBACK.free_text);
  expect(text()).toContain(FEEDBACK.page_path);
  expect(text()).toContain(FEEDBACK.run_id);
  expect(text()).toContain(FEEDBACK.on_account_deletion);
  expect(text()).toContain("尚未定值");
  expect(text()).toContain(FEEDBACK.note);
});

test("丙-154② a configured retention window prints the number, not 尚未定值", async () => {
  vi.stubGlobal("fetch", () =>
    json({
      collecting: false,
      retention_days: 0,
      events: EVENTS,
      note: "no free-text column",
      feedback: { ...FEEDBACK, retention_days: 90, note: undefined },
      kept: KEPT.filter((entry) => entry.retention_days !== null),
    }),
  );
  await render(<DataPolicy />, () => text().includes("回報問題的資料"));

  expect(text()).toContain("90 天");
  expect(text()).not.toContain("尚未定值");
});

test("NFR-002 every class of data states the days this deployment keeps it", async () => {
  vi.stubGlobal("fetch", () =>
    json({
      collecting: false,
      retention_days: 0,
      events: EVENTS,
      note: "no free-text column",
      feedback: FEEDBACK,
      kept: KEPT,
    }),
  );
  await render(<DataPolicy />, () => text().includes("你的東西各自保存多久"));

  const heading = Array.from(container.querySelectorAll("h2")).find(
    (h) => h.textContent === "你的東西各自保存多久",
  )!;
  expect(Array.from(heading.nextElementSibling!.children).map((li) => li.textContent)).toEqual([
    "你上傳的測試資料：90 天",
    "試跑產出的檔案：91 天",
    "打包好的下載檔案：30 天",
    "試跑的執行過程（按月整批刪除，最多會再多留一個月）：92 天",
    "操作稽核紀錄：這個部署尚未定值",
    "試跑紀錄本身：沒有期限，一直保留",
  ]);
  expect(text()).not.toContain("核定中");
});

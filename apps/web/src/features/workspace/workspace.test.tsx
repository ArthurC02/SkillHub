import { StrictMode, act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { onlineManager, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { queryClient } from "../../core/api/queryClient";
import { Downloads } from "../packaging";
import { RunTrace } from "../runs/trace/RunTrace.page";
import { WorkspaceAccount } from "./account/WorkspaceAccount.page";
import { WorkspaceRuns } from "../runs/list/WorkspaceRuns.page";
import { WorkspaceSkills } from "./skills/WorkspaceSkills.page";
import { SkillDetail } from "../skill/detail/SkillDetail.page";
import { ImportSkill } from "../creation/import/ImportSkill.page";
import { CreateHub } from "../creation/components/CreateHub";
import { CancelRunControl } from "../runs/trace/components/CancelRunControl";
import {
  ME as SESSION,
  CREDIT_STATEMENT,
  CREDIT_BALANCE as BALANCE,
  IMPORT_LIMITS,
  platformResponse,
  RUN_DETAIL,
  SKILL_VERSIONS,
  VERSION,
  VERSION_DIFF,
  skillDetail,
} from "../../testing/fixtures/platform";
import { useForkSkill } from "../skill/skills.service";
import { BundleSection } from "../publishing";
import { AnalyticsEventsSection } from "./policy/components/AnalyticsEventsSection";
import type { DataRetentionPolicy } from "../../core/api/types";
import { DEFAULT_WAIT_MS, pollUntil } from "../../testing/poll";
import { queryKeys } from "../../core/api/queryKeys";

const SKILL = "11111111-1111-1111-1111-111111111111";
const TEST_CASE = "55555555-5555-5555-5555-555555555555";
const RUN = "9b1d4f2e-77c3-4a2b-8f10-3c9e5a6b7d20";
const CANCEL_NOTE = "已送出取消要求；在工作負載真的停下來之前，這個 Run 會維持目前的狀態。";
const ARTIFACT = "33333333-3333-3333-3333-333333333333";

let container: HTMLDivElement;
let root: Root;
const scrollIntoView = HTMLElement.prototype.scrollIntoView;

beforeEach(() => {
  onlineManager.setOnline(true);
  HTMLElement.prototype.scrollIntoView = vi.fn();
  queryClient.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  await act(async () => queryClient.cancelQueries());
  onlineManager.setOnline(true);
  container.remove();
  vi.unstubAllGlobals();
  if (scrollIntoView) HTMLElement.prototype.scrollIntoView = scrollIntoView;
  else delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
});

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    params,
    className,
    children,
    tabIndex,
  }: {
    to: string;
    params?: Record<string, string>;
    className?: string;
    children?: unknown;
    tabIndex?: number;
  }) => (
    <a
      className={className}
      tabIndex={tabIndex}
      href={Object.entries(params ?? {}).reduce((acc, [k, v]) => acc.replace(`$${k}`, v), to)}
    >
      {children as never}
    </a>
  ),
  useParams: () => ({ runId: RUN, skillId: SKILL }),
  useSearch: () => ({}),
  useNavigate: () => () => Promise.resolve(),
}));

function json(body: unknown, status = 200) {
  return Promise.resolve(
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }),
  );
}

async function render(node: ReactNode, settled: () => boolean) {
  await act(async () => {
    root = createRoot(container);
    root.render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>{node}</QueryClientProvider>
      </StrictMode>,
    );
  });
  await waitFor(settled);
}

function waitFor(done: () => boolean, timeoutMs = DEFAULT_WAIT_MS) {
  return pollUntil(done, () => container.textContent, timeoutMs);
}

function button(text: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll("button")).find((b) =>
    (b.textContent ?? "").includes(text),
  );
}

const text = () => container.textContent ?? "";

async function open(label: string) {
  const details = Array.from(container.querySelectorAll("details")).find((d) =>
    (d.querySelector("summary")?.textContent ?? "").includes(label),
  )!;
  await act(async () => {
    details.open = true;
    details.dispatchEvent(new Event("toggle"));
  });
}

const RUN_ROW = {
  run_id: RUN,
  status: "succeeded",
  skill_id: SKILL,
  skill_name: "CSV 清理",
  skill_version_id: "22222222-2222-2222-2222-222222222222",
  provider: "self-hosted",
  cleanup_status: { value: "cleaned", label: "已清理", note: "沙箱與其資源已回收。" },
  evaluation: {
    value: "met",
    label: "符合",
    note: "依這次試跑當時的驗收條件判定為符合。",
  },
  created_at: "2026-08-17T00:00:00Z",
  finished_at: "2026-08-17T00:04:00Z",
};

test("WS-004 an activity row words `succeeded` as execution, never as a pass", async () => {
  vi.stubGlobal("fetch", () => json({ runs: [RUN_ROW] }));
  await render(<WorkspaceRuns />, () => text().includes("CSV 清理"));

  expect(container.querySelector("h1")?.textContent).toBe("試跑活動");
  expect(text()).toContain("僅收錄試跑；創作、打包、發佈各自保留");
  expect(text()).toContain("執行狀態：執行完成");
  expect(text()).toContain("任務判定：符合");
  expect(text().indexOf("任務判定")).toBeLessThan(text().indexOf("執行狀態"));
  expect(text()).not.toContain("成功");
});

test("an activity row returns directly to its owner-backed 小工具, Version and 測試題", async () => {
  vi.stubGlobal("fetch", () => json({ runs: [{ ...RUN_ROW, test_case_id: TEST_CASE }] }));
  await render(<WorkspaceRuns />, () => text().includes("CSV 清理"));

  const row = container.querySelector(".download-item")!;
  expect(row.querySelector(`a[href="/skills/${SKILL}"]`)?.textContent).toContain("CSV 清理");
  expect(
    row.querySelector(`a[href="/skills/${SKILL}/versions/${RUN_ROW.skill_version_id}"]`)
      ?.textContent,
  ).toBe("這次的版本");
  expect(row.querySelector(`a[href="/lab/test-cases/${TEST_CASE}"]`)?.textContent).toBe("測試題");
  expect(row.querySelector(`a[href="/runs/${RUN}"]`)?.textContent).toBe("查看結果");
});

test("a historic activity row without a 測試題 id does not invent a 測試題 link", async () => {
  vi.stubGlobal("fetch", () => json({ runs: [RUN_ROW] }));
  await render(<WorkspaceRuns />, () => text().includes("CSV 清理"));

  const row = container.querySelector(".download-item")!;
  expect(row.textContent).not.toContain("測試題");
  expect(row.querySelector(`a[href="/skills/${SKILL}"]`)).not.toBeNull();
  expect(
    row.querySelector(`a[href="/skills/${SKILL}/versions/${RUN_ROW.skill_version_id}"]`),
  ).not.toBeNull();
});

test("WS-004 activity groups every run by the decision its server facts support", async () => {
  vi.stubGlobal("fetch", () =>
    json({
      runs: [
        {
          ...RUN_ROW,
          run_id: "run-decision",
          skill_name: "需要判斷的小工具",
          evaluation: { value: "partially_met", label: "部分符合", note: "仍需判斷。" },
        },
        {
          ...RUN_ROW,
          run_id: "run-active",
          skill_name: "執行中的小工具",
          status: "running",
          finished_at: undefined,
          evaluation: { value: "not_evaluated", label: "未評估", note: "還在跑。" },
        },
        {
          ...RUN_ROW,
          run_id: "run-failed",
          skill_name: "執行失敗的小工具",
          status: "failed",
          evaluation: { value: "not_evaluated", label: "未評估", note: "沒有判定。" },
        },
        {
          ...RUN_ROW,
          run_id: "run-evaluation-failed",
          skill_name: "評估失敗的小工具",
          evaluation: {
            value: "evaluation_failed",
            label: "評估失敗",
            note: "沒有產生判定。",
          },
        },
        {
          ...RUN_ROW,
          run_id: "run-cancelled",
          skill_name: "已取消的小工具",
          status: "cancelled",
          evaluation: { value: "not_evaluated", label: "未評估", note: "沒有判定。" },
        },
        { ...RUN_ROW, run_id: "run-recent", skill_name: "最近完成的小工具" },
      ],
    }),
  );
  await render(<WorkspaceRuns />, () => text().includes("最近完成的小工具"));

  const sectionText = (heading: string) =>
    Array.from(container.querySelectorAll("h2"))
      .find((node) => node.textContent === heading)
      ?.closest("section")?.textContent ?? "";

  expect(sectionText("需要留意")).toContain("需要判斷的小工具");
  expect(sectionText("需要留意")).toContain("執行失敗的小工具");
  expect(sectionText("需要留意")).toContain("評估失敗的小工具");
  expect(sectionText("需要留意")).toContain("檢視證據");
  expect(sectionText("需要留意")).toContain("查看原因");
  expect(sectionText("需要留意")).toContain("查看評估狀態");
  expect(sectionText("執行中")).toContain("執行中的小工具");
  expect(sectionText("執行中")).toContain("查看進度");
  expect(sectionText("最近結束")).toContain("最近完成的小工具");
  expect(sectionText("最近結束")).toContain("已取消的小工具");
  expect(sectionText("最近結束")).toContain("查看結果");
  expect(container.querySelectorAll(".download-item")).toHaveLength(6);
});

test("O11Y-004 the policy event table keeps its accessible columns in mobile cards", async () => {
  const policy: DataRetentionPolicy = {
    collecting: true,
    retention_days: 180,
    events: [
      {
        name: "search_performed",
        when: "a search is submitted",
        attributes: ["query_length", "query_language"],
        not_recorded: "not one word of the query itself",
      },
      {
        name: "session_started",
        when: "a participant signs in",
        attributes: ["participant_id"],
        not_recorded: "the participant's password",
      },
    ],
    note: "Event data is retained for this deployment.",
    feedback: {
      what: "Feedback data",
      collected: [],
      free_text: "Participant written feedback",
      kind: [],
      page_path: "The current route",
      run_id: "The current 試跑紀錄",
      on_account_deletion: "Feedback is retained",
      retention_days: null,
    },
  };

  await render(
    <AnalyticsEventsSection isPending={false} paused={false} error={null} data={policy} />,
    () => container.querySelectorAll(".responsive-table tbody tr").length === 2,
  );

  const table = container.querySelector<HTMLTableElement>("table");
  const wrapper = container.querySelector<HTMLDivElement>(".table-scroll");
  expect(table?.classList.contains("responsive-table")).toBe(true);
  expect(table?.querySelectorAll("caption")).toHaveLength(1);
  expect(Array.from(table!.querySelectorAll("thead th"), (cell) => cell.textContent)).toEqual([
    "事件",
    "什麼時候產生",
    "記了哪些欄位",
    "沒有記什麼",
  ]);
  expect(wrapper?.tabIndex).toBe(-1);

  const rows = Array.from(table!.querySelectorAll("tbody tr"));
  expect(rows.map((row) => row.querySelector('th[scope="row"] code')?.textContent)).toEqual([
    "search_performed",
    "session_started",
  ]);
  expect(
    rows.map((row) =>
      Array.from(
        row.querySelectorAll<HTMLTableCellElement>("th, td"),
        (cell) => cell.dataset.label,
      ),
    ),
  ).toEqual([
    ["事件", "什麼時候產生", "記了哪些欄位", "沒有記什麼"],
    ["事件", "什麼時候產生", "記了哪些欄位", "沒有記什麼"],
  ]);
  expect(rows.every((row) => row.querySelectorAll("th[scope='row']").length === 1)).toBe(true);
});

test("WS-004 an unevaluated run says 未評估, which is not a blank and not a pass", async () => {
  vi.stubGlobal("fetch", () =>
    json({
      runs: [
        {
          ...RUN_ROW,
          evaluation: {
            value: "not_evaluated",
            label: "未評估",
            note: "這次試跑還沒有任務判定。執行狀態說的是工作負載跑完了沒有,不是任務有沒有做到。",
          },
        },
        {
          ...RUN_ROW,
          run_id: "run-9",
          evaluation: {
            value: "evaluation_failed",
            label: "評估失敗",
            note: "判定沒有產生出來。這不代表任務失敗——沒有人判過,不是判過不合格。",
          },
        },
      ],
    }),
  );
  await render(<WorkspaceRuns />, () => text().includes("CSV 清理"));

  expect(text()).toContain("任務判定：未評估");
  expect(text()).toContain("不是任務有沒有做到");
  expect(text()).toContain("任務判定：評估失敗");
  expect(text()).toContain("這不代表任務失敗");
  expect(container.querySelectorAll(".badge-danger")).toHaveLength(0);
});

test("WS-004 a run whose sandbox was not cleaned up says so on the row", async () => {
  vi.stubGlobal("fetch", () =>
    json({
      runs: [
        { ...RUN_ROW, status: "failed", status_reason: "the provider could not carry the attempt" },
        {
          ...RUN_ROW,
          run_id: "run-2",
          cleanup_status: { value: "failed", label: "清理失敗", note: "平台會重試。" },
        },
      ],
    }),
  );
  await render(<WorkspaceRuns />, () => text().includes("執行失敗"));

  expect(text()).toContain("the provider could not carry the attempt");
  expect(text()).toContain("清理失敗");
  expect(text()).toContain("平台會重試。");
  expect(
    Array.from(container.querySelectorAll("[title]")).map((e) => e.getAttribute("title")),
    "a `title=` is back on this page, duplicating text that is already visible",
  ).toEqual([]);
  expect(text()).toContain("已清理");
  const cleanupBadge = Array.from(container.querySelectorAll(".badge")).find((badge) =>
    badge.textContent?.includes("已清理"),
  );
  expect(cleanupBadge?.classList.contains("badge-positive")).toBe(true);
  expect(container.querySelectorAll(".badge-unverified")).toHaveLength(0);
  expect(container.querySelectorAll(".badge-danger")).toHaveLength(1);
});

test.each(["a-state-from-a-newer-server", "constructor", "toString", "__proto__"])(
  "an unfamiliar cleanup state %s is still rendered as words with a neutral badge",
  async (value) => {
    vi.stubGlobal("fetch", () =>
      json({
        runs: [
          {
            ...RUN_ROW,
            cleanup_status: {
              value: "cleaning_up",
              label: "清理中",
              note: "沙箱正在拆除。這是暫時狀態,會自己結束。",
            },
          },
          {
            ...RUN_ROW,
            run_id: "run-3",
            cleanup_status: {
              value,
              label: value,
              note: "這個平台版本沒有這個清理狀態的說明,值照原樣顯示,不猜測它的意思。",
            },
          },
        ],
      }),
    );
    await render(<WorkspaceRuns />, () => text().includes("清理中"));

    expect(text()).toContain("清理狀態：清理中");
    expect(text()).toContain(value);
    const badge = Array.from(container.querySelectorAll(".badge-row span")).find(
      (element) => element.textContent?.trim() === `清理狀態：${value}`,
    );
    expect(badge?.className).toBe("badge badge-unverified");
    for (const badge of container.querySelectorAll(".badge")) {
      expect(badge.textContent?.trim(), "a badge with no word (§2.3)").not.toBe("");
    }
  },
);

test("WS-002 empty activity states the visible result and keeps the next step", async () => {
  vi.stubGlobal("fetch", () => json({ runs: [] }));
  await render(<WorkspaceRuns />, () => text().includes("目前沒有可顯示的試跑紀錄"));

  expect(text()).toContain("目前沒有可顯示的試跑紀錄。");
  expect(text()).not.toContain("沒有發生過");
  expect(text()).not.toContain("不是紀錄被清掉了");
  expect(container.querySelector('a[href="/lab/test-cases"]')?.textContent).toBe("測試題");
});

const SCANNED = {
  risk: {
    scan_status: "scanned",
    level: "disclosed",
    warnings: 0,
    disclosures: [
      { code: "script-file", label: "含可執行 Script 檔案", note: "平台不曾執行它們。" },
    ],
    note: "來自匯入時的靜態掃描,不執行套件內任何程式碼;開啟小工具可看逐項結果。",
  },
  verification: {
    value: "scanned",
    label: "已掃描",
    note: "匯入這個版本時做過靜態掃描,不執行套件內任何程式碼;逐項結果在小工具頁面。",
    scanned_at: "2026-08-01T10:00:00Z",
  },
} as const;

const FORKED = {
  risk: {
    scan_status: "unavailable",
    level: "unknown",
    warnings: 0,
    disclosures: [],
    note: "此結果尚無掃描紀錄,狀態未知——不代表已通過檢查。",
  },
  verification: {
    value: "not_measured",
    label: "未測量",
    note: "這個版本是複製一份進來的複本,靜態掃描是在來源工作區做的,平台沒有在你的工作區重跑。",
    scanned_at: null,
  },
} as const;

test("WS-004 a gallery card flags only what stops the skill being taken away", async () => {
  vi.stubGlobal("fetch", () =>
    json({
      skills: [
        {
          skill_id: SKILL,
          name: "自己匯入的",
          summary: "一份自己傳上來的套件。",
          redistribution: "self_supplied",
          access_restriction: null,
          ...SCANNED,
        },
        {
          skill_id: "00000000-0000-4000-8000-000000000003",
          name: "沒人判定過的",
          summary: "目錄裡還沒有人分類的內容。",
          redistribution: "unknown",
          access_restriction: null,
          ...SCANNED,
        },
        {
          skill_id: "00000000-0000-4000-8000-000000000004",
          name: "平台生成的",
          summary: "依任務描述生成出來的。",
          redistribution: "generated",
          access_restriction: null,
          ...SCANNED,
        },
        {
          skill_id: "00000000-0000-4000-8000-000000000002",
          name: "複製而來",
          summary: "從目錄複製一份的。",
          redistribution: "allowed",
          access_restriction: null,
          forked_from_skill_id: "00000000-0000-4000-8000-000000000005",
          ...FORKED,
        },
      ],
      limit: 100,
      truncated: true,
      total: 137,
    }),
  );
  await render(<WorkspaceSkills />, () => text().includes("一份自己傳上來的套件"));

  const flags = (name: string) =>
    Array.from(container.querySelectorAll(".skill-card"))
      .find((card) => (card.textContent ?? "").includes(name))
      ?.querySelector(".skill-card-flags")?.textContent ?? "";
  expect(flags("沒人判定過的")).toContain("授權未知，不能打包");
  expect(flags("平台生成的")).toContain("平台生成，未經人工檢視");
  expect(flags("自己匯入的")).not.toContain("可下載");
  expect(text(), "a card that can be taken away still says so").not.toContain("可打包下載");
  expect(text()).toContain("已顯示 4 / 137 個小工具");
  expect(button("載入更多")).toBeDefined();

  expect(text(), "清單有列的時候，那句『公開目錄的不在』才是它在做的事").toContain(
    "公開目錄的不在",
  );
});

test("WS-004 a forked card reaches its source from the manage menu, and claims no scan", async () => {
  vi.stubGlobal("fetch", () =>
    json({
      skills: [
        {
          skill_id: SKILL,
          name: "複製而來",
          summary: "從目錄複製一份的。",
          redistribution: "allowed",
          access_restriction: null,
          forked_from_skill_id: "00000000-0000-4000-8000-000000000005",
          ...FORKED,
        },
      ],
      limit: 100,
      truncated: false,
      total: 1,
    }),
  );
  await render(<WorkspaceSkills />, () => text().includes("從目錄複製一份的"));

  const menu = container.querySelector(".skill-menu")!;
  expect(Array.from(menu.querySelectorAll("a"), (a) => a.getAttribute("href"))).toContain(
    "/skills/00000000-0000-4000-8000-000000000005",
  );
  expect(container.querySelector(".skill-card-flags")).toBeNull();
  expect(text()).not.toContain("未發現警告");
});

test("WS-004 a gallery card keeps the scan's warning count and drops the all-clear sentence", async () => {
  vi.stubGlobal("fetch", () =>
    json({
      skills: [
        {
          skill_id: SKILL,
          name: "有警告的",
          summary: "掃出兩個警告。",
          redistribution: "self_supplied",
          access_restriction: null,
          risk: { ...SCANNED.risk, warnings: 2, disclosures: [] },
          verification: SCANNED.verification,
        },
      ],
      limit: 100,
      truncated: false,
      total: 1,
    }),
  );
  await render(<WorkspaceSkills />, () => text().includes("掃出兩個警告"));

  expect(container.querySelector(".skill-card-flags")?.textContent).toBe("警告 2");
  expect(text()).not.toContain("靜態掃描未發現警告");
});

test("WS-004 the own-skills list links each row on to its files and packaging", async () => {
  vi.stubGlobal("fetch", () =>
    json({
      skills: [
        {
          skill_id: SKILL,
          name: "CSV 清理",
          summary: "整理 CSV。",
          redistribution: "allowed",
          access_restriction: null,
          ...SCANNED,
        },
      ],
      limit: 100,
      truncated: false,
      total: 1,
    }),
  );
  await render(<WorkspaceSkills />, () => text().includes("CSV 清理"));

  const hrefs = Array.from(container.querySelectorAll("a")).map(
    (a) => a.getAttribute("href") ?? "",
  );
  expect(hrefs).toContain(`/skills/${SKILL}`);
  expect(hrefs).toContain(`/skills/${SKILL}/files`);
  expect(hrefs).toContain(`/skills/${SKILL}/package`);
  expect(hrefs).toContain("/workspace/runs");
  expect(hrefs).toContain("/workspace/downloads");
});

test("IA-9 the empty own-skills list offers importing as a link, not as prose", async () => {
  vi.stubGlobal("fetch", () => json({ skills: [], limit: 100, truncated: false, total: 0 }));
  await render(<WorkspaceSkills />, () => text().includes("還沒有任何小工具"));

  const hrefs = Array.from(container.querySelectorAll("a")).map(
    (a) => a.getAttribute("href") ?? "",
  );
  expect(hrefs).toContain("/workspace/import");
  expect(text()).toContain("空清單");
  expect(text()).toContain("不是讀取失敗");

  expect(text(), "空清單上仍然印著那句只對有列的清單成立的簡介").not.toContain("公開目錄的不在");
});

test("空清單先說它是哪一種空，三張建立卡才是它的動作（§3 checklist 第 1 條）", async () => {
  vi.stubGlobal("fetch", () => json({ skills: [], limit: 100, truncated: false, total: 0 }));
  await render(<WorkspaceSkills />, () => text().includes("還沒有任何小工具"));

  const absence = Array.from(container.querySelectorAll("p")).find((p) =>
    p.textContent?.includes("不是讀取失敗"),
  );
  const hub = container.querySelector("#create");
  expect(absence, "空狀態那一句不見了").toBeTruthy();
  expect(hub, "建立中心不見了").toBeTruthy();
  expect(
    Boolean(absence!.compareDocumentPosition(hub!) & Node.DOCUMENT_POSITION_FOLLOWING),
    "「還沒有任何小工具」必須排在「新增到資產庫」之前：答案先出來，動作在後面",
  ).toBe(true);
});

function stubSkillDetailPage(versions: unknown = SKILL_VERSIONS, versionsStatus = 200) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", (input: string) => {
    const url = String(input).replace(/^https?:\/\/[^/]+/, "");
    calls.push(url);
    const path = url.split("?")[0];
    if (path.endsWith("/versions")) return json(versions, versionsStatus);
    if (path.endsWith("/diff")) return json(VERSION_DIFF);
    if (path.startsWith("/api/skills/")) return json(skillDetail(SKILL, "PDF Summariser"));
    return json({ error: "not found" }, 404);
  });
  return calls;
}

test("WS-001 the detail page lists the versions, newest first, with the oldest saying why it has no comparison", async () => {
  stubSkillDetailPage();
  await render(<SkillDetail />, () => text().includes("v1"));
  await waitFor(() => text().includes("v1"));

  expect(text()).toContain("v2");
  expect(text()).toContain("v1");
  expect(text()).toContain("版本不可變");
  expect(text()).toContain("這是最早的版本，沒有上一版可以比較");
  expect(container.querySelector('time[datetime="2026-08-17T00:00:00Z"]')).not.toBeNull();
});

test("WS-001 第 4 條 比較 asks the contract's endpoint for the right two versions", async () => {
  const calls = stubSkillDetailPage();
  await render(<SkillDetail />, () => button("與上一版比較") !== undefined);
  await waitFor(() => button("與上一版比較") !== undefined);

  expect(calls.some((u) => u.includes("/diff"))).toBe(false);
  await act(async () => button("與上一版比較")?.click());
  await waitFor(() => text().includes("assets/logo.png"));

  const diff = calls.find((u) => u.includes("/diff"));
  expect(diff).toBe(
    `/skills/${SKILL}/diff?from=22222222-2222-2222-2222-111111111111&to=22222222-2222-2222-2222-222222222222`,
  );
  expect(text()).toContain("assets/logo.png");
  expect(text()).toContain("未提供逐行差異。");
});

test("WS-001 a version list that fails to read says so, and 401 says to log in", async () => {
  stubSkillDetailPage({ error: "not authenticated" }, 401);
  await render(<SkillDetail />, () => text().includes("版本歷史需要登入"));
  await waitFor(() => text().includes("版本歷史需要登入"));

  expect(text()).toContain("版本歷史需要登入");
  expect(text()).not.toContain("not authenticated");
  expect(text()).not.toContain("這是最早的版本");
});

function stubOwnSkillsWithFeatures(features?: Record<string, boolean>, invited = true) {
  vi.stubGlobal("fetch", (input: string) => {
    const path = String(input)
      .replace(/^https?:\/\/[^/]+/, "")
      .split("?")[0];
    if (path === "/me")
      return json({
        ...SESSION,
        email: "t@example.com",
        display_name: "tester",
        deletion_requested_at: null,
        purge_after: null,
        deletion_scope: null,
        invited,
        ...(features ? { features } : {}),
      });
    return json({
      skills: [
        {
          skill_id: SKILL,
          name: "CSV 清理",
          summary: "整理 CSV。",
          redistribution: "allowed",
          ...SCANNED,
        },
      ],
      limit: 100,
      truncated: false,
      total: 1,
    });
  });
}

test("GEN-008 ⛔ with the flag off, /library has no generation entry point", async () => {
  stubOwnSkillsWithFeatures();
  await render(<WorkspaceSkills />, () => text().includes("CSV 清理"));

  expect(text()).toContain("CSV 清理");
  expect(container.querySelector("#generate-task")).toBeNull();
  expect(text()).not.toContain("讓平台依你的描述做一個");
});

test("GEN-008 with the flag on, /library shows the door and not the workbench", async () => {
  stubOwnSkillsWithFeatures({ generate_skill: true });
  await render(<WorkspaceSkills />, () => text().includes("開始描述"));

  expect(container.querySelector("#generate-task"), "工作台又長回這一頁上了").toBeNull();

  const door = Array.from(container.querySelectorAll("a")).find((a) =>
    (a.textContent ?? "").includes("開始描述"),
  );
  expect(door, "生成入口沒有通往 Studio").toBeTruthy();
  expect(door!.getAttribute("href")).toBe("/workspace/creations");
});

const hub = () => container.querySelector<HTMLElement>(".create-hub");
const hubText = () => (hub()?.textContent ?? "").replace(/\s+/g, "");

test.each([false, true])(
  "all enabled intake paths remain keyboard stops when compact is %s",
  async (compact) => {
    stubOwnSkillsWithFeatures({ generate_skill: true });
    await render(<CreateHub generateExposed compact={compact} />, () =>
      text().includes("開始描述"),
    );

    const links = hub()!.querySelectorAll("a");
    expect(links).toHaveLength(3);
    for (const link of links) expect(link.getAttribute("tabindex")).toBe("0");
    expect(links[2].getAttribute("href")).toBe("/workspace/creations");
  },
);

test("資產庫有內容時把新增方式收成一條入口帶，而且沒有填色動作", async () => {
  stubOwnSkillsWithFeatures();
  await render(<WorkspaceSkills />, () => text().includes("CSV 清理"));

  expect(hub()).not.toBeNull();
  expect(hub()!.id).toBe("create");
  expect(hub()!.classList.contains("create-hub-compact")).toBe(true);

  const actions = container.querySelectorAll("a.action, button.action");
  expect(Array.from(actions).map((a) => a.getAttribute("href") ?? a.textContent)).toEqual([]);

  expect(hub()!.querySelectorAll("ul.create-cards").length).toBe(0);
  expect(hub()!.querySelectorAll("ul.create-links > li").length).toBe(2);
});

const HUB_UNINVITED_RULE = "平台目前只讓有封測邀請的帳號複製一份。";

test("資產庫新增入口 tells an uninvited account the invite rule beside the Catalog path, enforcer first", async () => {
  stubOwnSkillsWithFeatures(undefined, false);
  await render(<WorkspaceSkills />, () => hubText().includes(HUB_UNINVITED_RULE));

  const card = Array.from(hub()!.querySelectorAll("li")).find((li) =>
    (li.textContent ?? "").includes("從 Catalog 複製一份"),
  );
  expect(card, "the from-catalogue card is missing").toBeTruthy();
  const copy = (card!.textContent ?? "").replace(/\s+/g, "");
  expect(copy).toContain(HUB_UNINVITED_RULE);
  expect(copy.indexOf("平台"), "這一句沒有以強制者開頭").toBe(copy.indexOf(HUB_UNINVITED_RULE));
  expect(Array.from(card!.querySelectorAll("a")).map((a) => a.getAttribute("href"))).toContain("/");
});

test("資產庫新增入口 tells an invited account no invite rule", async () => {
  stubOwnSkillsWithFeatures();
  await render(<WorkspaceSkills />, () => text().includes("CSV 清理"));

  expect(hubText()).not.toContain("封測邀請");
});

test("資產庫新增入口 ⛔ with the flag off, the hub has no generation path", async () => {
  stubOwnSkillsWithFeatures();
  await render(<WorkspaceSkills />, () => text().includes("CSV 清理"));

  expect(hubText()).toContain("匯入套件");
  expect(hubText()).toContain("從Catalog複製一份");

  expect(hub()!.querySelector("#generate-task")).toBeNull();
  expect(hubText()).not.toContain("生成");
  expect(hubText()).not.toContain("即將推出");
});

test("空資產庫 uses the full cards to teach each intake path", async () => {
  vi.stubGlobal("fetch", () => json({ skills: [], limit: 100, truncated: false, total: 0 }));
  await render(<WorkspaceSkills />, () => text().includes("還沒有任何小工具"));

  expect(hub()!.querySelectorAll('[data-role="teaching"]').length).toBe(2);
});

test("有內容的資產庫 keeps every compact intake path and, for an uninvited account, the invite rule", async () => {
  stubOwnSkillsWithFeatures({ generate_skill: true }, false);
  await render(
    <WorkspaceSkills />,
    () => text().includes("開始描述") && hubText().includes(HUB_UNINVITED_RULE),
  );

  expect(hub()!.querySelectorAll('[data-role="teaching"]').length).toBe(0);
  expect(hub()!.querySelectorAll("a").length).toBe(3);
  expect(hub()!.querySelector(".create-links")).not.toBeNull();
  expect(hub()!.querySelector(".create-cards")).toBeNull();
  expect(hubText()).toContain(HUB_UNINVITED_RULE);
});

test("資產庫 with the flag on, the Studio entry appears exactly once on the page", async () => {
  stubOwnSkillsWithFeatures({ generate_skill: true });
  await render(<WorkspaceSkills />, () => text().includes("開始描述"));

  expect(container.querySelectorAll("#generate-task").length).toBe(0);

  const doors = Array.from(container.querySelectorAll("a")).filter(
    (a) => a.getAttribute("href") === "/workspace/creations",
  );
  expect(doors.length).toBe(1);
  expect(hub()!.querySelectorAll('a[href="/workspace/creations"]').length).toBe(1);
});

test("WS-005 deleting a skill says what survives it before anything is destroyed", async () => {
  const calls: [string, string | undefined][] = [];
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    calls.push([String(input), init?.method]);
    if (String(input).endsWith("/me")) return json(SESSION);
    if (init?.method === "DELETE") {
      return json({
        deleted: true,
        versions_retained: 2,
        note: "已從你的工作區、清單與搜尋移除；版本快照維持凍結，這次刪除不會移除它們；複製一份引用的共用套件物件不受影響",
      });
    }
    return json({
      skills: [
        {
          skill_id: SKILL,
          name: "CSV 清理",
          summary: "整理 CSV。",
          redistribution: "allowed",
          ...SCANNED,
        },
      ],
      limit: 100,
      total: 1,
      truncated: false,
    });
  });
  await render(<WorkspaceSkills />, () => text().includes("CSV 清理"));

  await act(async () => button("刪除")?.click());
  expect(text()).toContain("版本快照會凍結保留");
  expect(text()).not.toContain("再清除");
  expect(text()).toContain("別人 複製過的版本");
  expect(calls.some(([, method]) => method === "DELETE")).toBe(false);

  await act(async () => button("確認刪除")?.click());
  await waitFor(() => calls.some(([, method]) => method === "DELETE"));
  expect(calls.find(([, m]) => m === "DELETE")?.[0]).toContain(`/skills/${SKILL}`);

  await waitFor(() => text().includes("維持凍結"));
});

const ME = {
  ...SESSION,
  email: "tester@example.com",
  display_name: "tester",
  deletion_requested_at: null,
  purge_after: null,
  deletion_scope: null,
};

const DELETION_SCOPE =
  "寬限期結束前，你的帳號照常可用。到期後，你上傳的資料集、試跑產出，以及沒有任何人複製一份或執行過的小工具會連同檔案永久刪除。被其他使用者 複製過、或歷史試跑紀錄使用過的小工具版本會保留（它們的內容是別人的來源鏈），但你的身分會從上面移除，顯示為已刪除的使用者所有。";

const STATEMENT_NOTE = "花了多少，以這裡為準。";

function stubAccountFetch(
  handler: (input: string, init?: RequestInit) => Promise<Response>,
  statement: (before: string | null) => unknown = () => ({ entries: [], note: STATEMENT_NOTE }),
) {
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname.endsWith("/me/credits/entries")) {
      return json(statement(url.searchParams.get("before")));
    }
    if (url.pathname.endsWith("/me/credits")) return json(BALANCE);
    if (url.pathname === "/skills") {
      return json({ skills: [], limit: 100, truncated: false, total: 0 });
    }
    if (url.pathname === "/me/bundles") return json({ bundles: [] });
    return handler(input, init);
  });
}

test("CRED-009 the account page lists what each credit went to and links only the runs it names", async () => {
  stubAccountFetch(
    () => json(ME),
    () => ({
      entries: [
        {
          id: "c3333333-3333-4333-8333-333333333333",
          kind: "debit",
          label: "試跑",
          delta_credits: -7,
          estimated: true,
          created_at: "2026-09-03T00:00:00Z",
          run_id: RUN,
        },
        {
          id: "c2222222-2222-4222-8222-222222222222",
          kind: "debit",
          label: "互動創作",
          delta_credits: -4,
          estimated: false,
          created_at: "2026-09-02T00:00:00Z",
        },
        {
          id: "c1111111-1111-4111-8111-111111111111",
          kind: "grant",
          label: "營運者授予",
          delta_credits: 100,
          estimated: false,
          created_at: "2026-09-01T00:00:00Z",
        },
      ],
      note: STATEMENT_NOTE,
    }),
  );
  await render(<WorkspaceAccount />, () => text().includes("營運者授予"));

  expect(text()).toContain("目前餘額 120 點");
  const rows = Array.from(container.querySelectorAll("li")).map((li) => li.textContent ?? "");
  expect(rows[0]).toContain("-7 點");
  expect(rows[0]).toContain("估計");
  expect(rows[1]).not.toContain("估計");
  expect(rows[2]).toContain("+100 點");
  const links = Array.from(container.querySelectorAll("li a")).map((a) => a.getAttribute("href"));
  expect(links, "only the entry that names a run may link to one").toEqual([`/runs/${RUN}`]);
  expect(text()).toContain(STATEMENT_NOTE);
  expect(button("載入更早的紀錄")).toBeUndefined();
});

test("the account page keeps publishing setup in the publishing workspace", async () => {
  stubAccountFetch(() => json(ME));
  await render(<WorkspaceAccount />, () => text().includes("目前餘額"));

  expect(text()).not.toContain("發佈者名稱");
  expect(text()).not.toContain("Bundle");
});

test("CRED-009 older entries load with the cursor the server returned, and the last page offers no more", async () => {
  const befores: (string | null)[] = [];
  stubAccountFetch(
    () => json(ME),
    (before) => {
      befores.push(before);
      return before === "cursor-1"
        ? {
            entries: [
              {
                id: "c4444444-4444-4444-8444-444444444444",
                kind: "topup",
                label: "儲值",
                delta_credits: 50,
                estimated: false,
                created_at: "2026-08-01T00:00:00Z",
              },
            ],
            note: STATEMENT_NOTE,
          }
        : {
            entries: [
              {
                id: "c5555555-5555-4555-8555-555555555555",
                kind: "grant",
                label: "營運者授予",
                delta_credits: 10,
                estimated: false,
                created_at: "2026-09-01T00:00:00Z",
              },
            ],
            next_before: "cursor-1",
            note: STATEMENT_NOTE,
          };
    },
  );
  await render(<WorkspaceAccount />, () => text().includes("營運者授予"));
  expect(text()).not.toContain("儲值");

  await act(async () => button("載入更早的紀錄")?.click());
  await waitFor(() => text().includes("儲值"));
  expect(befores).toContain("cursor-1");
  expect(text()).toContain("營運者授予");
  expect(button("載入更早的紀錄")).toBeUndefined();
});

test("CORE-007 requesting account deletion starts a grace period and shows the server's scope", async () => {
  const calls: [string, string | undefined][] = [];
  stubAccountFetch((input: string, init?: RequestInit) => {
    calls.push([String(input), init?.method]);
    if (init?.method === "DELETE") {
      return json({
        deletion_requested_at: "2026-08-18T00:00:00Z",
        purge_after: "2026-09-17T00:00:00Z",
        cancellable: true,
        scope: DELETION_SCOPE,
      });
    }
    return json(ME);
  });
  await render(<WorkspaceAccount />, () => text().includes("刪除我的帳號"));

  await act(async () => button("刪除我的帳號")?.click());
  expect(text()).toContain("不會立刻刪掉任何東西");
  expect(text()).toContain("寬限期內可以提出取消");
  expect(text()).not.toContain("隨時可以取消");
  expect(calls.some(([, m]) => m === "DELETE")).toBe(false);

  await act(async () => button("確認開始刪除")?.click());
  await waitFor(() => text().includes("寬限期結束前"));
  expect(calls.find(([, m]) => m === "DELETE")?.[0]).toContain("/me");
});

test("丙-150 a failed deletion request says the fixed sentence, not the server's raw body, in role=alert", async () => {
  stubAccountFetch((_input: string, init?: RequestInit) => {
    if (init?.method === "DELETE") {
      return json({ error: "internal error exploding pants" }, 500);
    }
    return json(ME);
  });
  await render(<WorkspaceAccount />, () => text().includes("刪除我的帳號"));

  await act(async () => button("刪除我的帳號")?.click());
  await act(async () => button("確認開始刪除")?.click());
  await waitFor(() => container.querySelector('[role="alert"]') !== null);

  const alert = container.querySelector('[role="alert"]');
  expect(alert, "the failure sentence is not in role=alert").toBeTruthy();
  expect(alert?.textContent).toBe("未能取得操作結果，請以最新帳號狀態確認是否需要再操作。");
  expect(text()).not.toContain("exploding pants");
  const status = container.querySelector('[role="status"]');
  expect(status?.textContent ?? "").not.toContain("未能取得操作結果");
});

test("丙-150 a 409 on cancel (deletion already irreversible) says so, not the server's raw body", async () => {
  stubAccountFetch((_input: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      return json({ error: "刪除已經不可逆，無法再變更" }, 409);
    }
    return json({
      ...ME,
      deletion_requested_at: "2026-08-18T00:00:00Z",
      purge_after: "2026-09-17T00:00:00Z",
      deletion_scope: DELETION_SCOPE,
    });
  });
  await render(<WorkspaceAccount />, () => text().includes("刪除申請中"));

  await act(async () => button("取消刪除申請")?.click());
  await waitFor(() => text().includes("刪除已經不可逆，無法再變更。"));
  expect(text()).not.toContain("already irreversible");
});

test("設計 §2.6 the workspace UUID is behind a disclosure, not flat beside the account name", async () => {
  stubAccountFetch(() => json(ME));
  await render(<WorkspaceAccount />, () => text().includes("刪除我的帳號"));

  const fold = Array.from(container.querySelectorAll("details")).find((d) =>
    (d.querySelector("summary")?.textContent ?? "").includes("工作區識別碼"),
  );
  expect(fold, "the workspace id is not behind a disclosure").toBeTruthy();
  expect(fold!.textContent).toContain(SESSION.workspace_id);
  const flat = Array.from(container.querySelectorAll("p"))
    .map((p) => p.textContent ?? "")
    .join("");
  expect(flat, "the workspace id is flat on the page again").not.toContain(SESSION.workspace_id);
  expect(text()).toContain("tester@example.com");
});

test("CORE-007 a pending deletion is a state with a date and a way out, not a receipt", async () => {
  const posts: string[] = [];
  stubAccountFetch((input: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      posts.push(String(input));
      return json({ deletion_requested_at: null });
    }
    return json({
      ...ME,
      deletion_requested_at: "2026-08-18T00:00:00Z",
      purge_after: "2026-09-17T00:00:00Z",
      deletion_scope: DELETION_SCOPE,
    });
  });
  await render(<WorkspaceAccount />, () => text().includes("刪除申請中"));

  expect(container.querySelector('time[datetime="2026-09-17T00:00:00Z"]')).not.toBeNull();
  expect(text()).toContain("能否取消，以伺服器收到操作時的狀態為準");
  expect(text()).not.toContain("隨時可以取消");
  expect(text()).toContain(DELETION_SCOPE);

  await act(async () => button("取消刪除申請")?.click());
  await waitFor(() => posts.length > 0);
  expect(posts[0]).toContain("/me/deletion/cancel");
});

const ARTIFACT_ROW = {
  artifact_id: ARTIFACT,
  skill_id: SKILL,
  skill_version_id: "22222222-2222-2222-2222-222222222222",
  target: "standard" as const,
  file_name: "csv-cleanup-v2.zip",
  size_bytes: 4096,
  content_hash: "sha256:bbbb",
  manifest_hash: "sha256:cccc",
  status: "available" as const,
  servable: true,
  serve_state: { value: "available", label: "可下載", note: "" },
  version_number: 2,
  latest_version_number: 5,
  version_state: {
    value: "superseded",
    label: "v2（這個小工具已經到 v5）",
    note: "這一份是 v2 的內容,而且不會改變——版本是不可變的。要拿 v5 的內容,回到該小工具對 v5 重新打包一次。",
  },
  expires_at: "2099-01-01T00:00:00Z",
  created_at: "2026-08-17T00:00:00Z",
  download_count: 2,
  includes_test_cases: false,
};

test("WS-004 a download row says which version it is and whether a newer one exists", async () => {
  vi.stubGlobal("fetch", () => json({ downloads: [ARTIFACT_ROW] }));
  await render(<Downloads />, () => text().includes("csv-cleanup-v2.zip"));

  expect(text()).toContain("v2（這個小工具已經到 v5）");
  expect(text()).toContain("重新打包");
  expect(text()).toContain("可下載");
  expect(container.querySelector('a[href*="/content"]')).not.toBeNull();
});

test("WS-004 the download history answers 誰 and 何時 per download, not just a count", async () => {
  const urls: string[] = [];
  vi.stubGlobal("fetch", (input: string) => {
    urls.push(String(input));
    if (String(input).includes("/records")) {
      return json({
        records: [
          { downloaded_at: "2026-08-17T09:00:00Z", actor: "tester" },
          { downloaded_at: "2026-08-17T10:00:00Z", actor: "deleted user" },
        ],
      });
    }
    return json({ downloads: [ARTIFACT_ROW] });
  });
  await render(<Downloads />, () => text().includes("csv-cleanup-v2.zip"));

  expect(urls.some((u) => u.includes("/records"))).toBe(false);

  await open("誰下載過");
  await waitFor(() => text().includes("tester"));

  expect(urls.some((u) => u.includes(`/downloads/${ARTIFACT}/records`))).toBe(true);
  expect(container.querySelector('time[datetime="2026-08-17T09:00:00Z"]')).not.toBeNull();
  expect(text()).toContain("deleted user");
  expect(text()).toContain("與平台稽核事件的保存期限、可見範圍不同");
});

test("unreadable download history keeps the artifact usable and can recover by rereading", async () => {
  let historyReads = 0;
  vi.stubGlobal("fetch", (input: string) => {
    if (String(input).endsWith(`/downloads/${ARTIFACT}/records`)) {
      historyReads++;
      return json({
        records: [
          {
            downloaded_at: "2026-08-17T09:00:00Z",
            actor: historyReads === 1 ? {} : "recovered reader",
          },
        ],
      });
    }
    return json({ downloads: [ARTIFACT_ROW] });
  });
  await render(<Downloads />, () => text().includes("csv-cleanup-v2.zip"));
  await open("誰下載過");
  await waitFor(() => text().includes("暫時無法讀取逐筆下載紀錄"));

  expect(historyReads).toBe(1);
  expect(container.querySelector(`a[href="/downloads/${ARTIFACT}/content"]`)).not.toBeNull();
  expect(text()).toContain("csv-cleanup-v2.zip");
  expect(text()).not.toContain("目前沒有可顯示的套件");

  await act(async () => button("再試一次")!.click());
  await waitFor(
    () => historyReads === 2 && !button("再試一次") && !text().includes("載入下載紀錄中"),
  );
  expect(historyReads).toBe(2);
  expect(text()).toContain("recovered reader");
  expect(text()).not.toContain("暫時無法讀取逐筆下載紀錄");
  expect(container.querySelector('time[datetime="2026-08-17T09:00:00Z"]')).not.toBeNull();
});

const RUN_ARTIFACT = {
  artifact_id: "aaaa1111-2222-3333-4444-555566667777",
  file_name: "cleaned.csv",
  content_type: "text/csv",
  size_bytes: 2048,
  content_hash: "sha256:dddd",
  created_at: "2026-08-17T00:03:00Z",
  purged: false,
};

function stubRunPage(artifacts: unknown[], onDelete?: (url: string) => void, truncated = false) {
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === "DELETE") {
      onDelete?.(url);
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    if (url.includes("/artifacts")) return json({ artifacts, truncated });
    if (url.split("?")[0].endsWith(`/runs/${RUN}`)) return json(RUN_DETAIL);
    if (url.includes("/trace"))
      return json({
        run_id: RUN,
        status: "succeeded",
        complete: true,
        skills: [],
        resources_read: 0,
        tool_calls: {
          total: 0,
          succeeded: 0,
          failed: 0,
          total_duration_ms: 0,
          slowest_duration_ms: 0,
        },
        errors: [],
        steps: [],
      });
    return json({ error: "not found" }, 404);
  });
}

test("a run output deletion names its file and preserves its recorded evidence", async () => {
  const deletes: string[] = [];
  stubRunPage([RUN_ARTIFACT], (url) => deletes.push(url));
  await render(<RunTrace />, () => text().includes("cleaned.csv"));

  const hrefs = Array.from(container.querySelectorAll("a")).map(
    (a) => a.getAttribute("href") ?? "",
  );
  expect(hrefs.some((h) => h.includes("/artifacts/"))).toBe(false);
  expect(text()).toContain("控制平面不打開它");

  await act(async () => button("刪除")?.click());
  expect(container.querySelector(".confirm-scope")?.textContent).toContain("cleaned.csv");
  expect(text()).toContain("試跑紀錄、評估判定與其他產出保留");
  expect(deletes).toHaveLength(0);

  await act(async () => button("確認刪除")?.click());
  await waitFor(() => deletes.length > 0);
  expect(deletes[0]).toContain(`/runs/${RUN}/artifacts/${RUN_ARTIFACT.artifact_id}`);
});

test("SEC-006 a purged output keeps its row and says the bytes are gone", async () => {
  stubRunPage([{ ...RUN_ARTIFACT, purged: true, expires_at: "2026-08-16T00:00:00Z" }]);
  await render(<RunTrace />, () => text().includes("cleaned.csv"));

  expect(text()).toContain("檔案已不存在");
  expect(text()).toContain("曾經產生過這個檔案」仍然是事實");
});

test("RUN-002 says when the sandbox had to drop some output files", async () => {
  stubRunPage([], undefined, true);
  await render(<RunTrace />, () => text().includes("有些產出未被收集"));

  expect(text()).toContain("清單只保留成功收集的檔案");
  expect(text()).toContain("無法據此判定這次試跑沒有產生檔案");
  expect(text()).not.toContain("這次試跑沒有留下任何檔案產出");
});

test("WS-004 an empty download snapshot says when it was read and offers a way to check", async () => {
  const urls: string[] = [];
  vi.stubGlobal("fetch", (input: string) => {
    urls.push(String(input));
    return json({ downloads: [{ ...ARTIFACT_ROW, download_count: 0 }] });
  });
  await render(<Downloads />, () => text().includes("csv-cleanup-v2.zip"));

  await open("誰下載過");

  expect(text()).toContain("這份清單取得時還沒有下載紀錄");
  expect(text()).toContain("建立套件不等於取走檔案");
  expect(text()).toContain("若已下載，可重新整理核對");
  expect(urls.some((u) => u.includes("/records"))).toBe(false);
});

test("WS-004 a fork invalidates the list it writes to, and does not touch the search key", async () => {
  vi.stubGlobal("fetch", () =>
    json(
      {
        skill_id: "abcdef01-2345-4789-abcd-0123456789ab",
        version_id: "abcdef02-2345-4789-abcd-0123456789ab",
        version_number: 1,
        name: "fork",
        summary: "",
        redistribution: "allowed",
      },
      201,
    ),
  );

  queryClient.setQueryData(["own-skills"], { skills: [] });
  queryClient.setQueryData(["skills", "search", "pdf"], { results: [] });

  const forks: ReturnType<typeof useForkSkill>[] = [];
  function ForkHarness() {
    forks.push(useForkSkill());
    return null;
  }
  await render(<ForkHarness />, () => forks.length > 0);
  await act(async () => {
    await forks.at(-1)!.mutateAsync(SKILL);
  });

  expect(queryClient.getQueryState(["own-skills"])?.isInvalidated).toBe(true);
  expect(queryClient.getQueryState(["skills", "search", "pdf"])?.isInvalidated).toBe(false);
});

test.each(["complete", "server", "unreadable", "refused"] as const)(
  "a %s import invalidates only the Library snapshots that may have changed",
  async (outcome) => {
    vi.stubGlobal("fetch", (input: string) => {
      if (String(input).endsWith("/me")) return json(platformResponse("/me").body);
      if (String(input).endsWith("/skills/import/limits")) return json(IMPORT_LIMITS);
      if (outcome === "server") return json({ error: "service unavailable" }, 503);
      if (outcome === "unreadable") return json(null, 201);
      if (outcome === "refused") return json({ error: "Unprocessable Entity" }, 422);
      return json(
        {
          shape: "skill",
          skills: [
            {
              path: "",
              skill_id: SKILL,
              version_id: "22222222-2222-2222-2222-222222222222",
              version_number: 1,
              content_hash: "sha256:aaaa",
              duplicate: false,
              findings: { errors: [], warnings: [], infos: [] },
            },
          ],
          refused: [],
          excluded_components: [],
        },
        201,
      );
    });
    queryClient.setQueryData(["own-skills"], { skills: [] });
    queryClient.setQueryData(["skills", "search", "pdf"], { results: [] });

    await render(
      <ImportSkill />,
      () =>
        button("開始匯入")?.disabled === false &&
        queryClient.getQueryState(queryKeys.me)?.status === "success",
    );
    const input = container.querySelector<HTMLInputElement>('input[type="url"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.bind(input);
      setter("https://github.com/example/skill");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      container
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await waitFor(() =>
      text().includes(
        outcome === "complete"
          ? "匯入完成"
          : outcome === "refused"
            ? "這次匯入未被接受"
            : "匯入結果尚未確認",
      ),
    );

    expect(
      queryClient.getQueryState(["own-skills"])?.isInvalidated,
      "an import that does not invalidate the Library leaves it without the skill just added",
    ).toBe(outcome !== "refused");
    expect(queryClient.getQueryState(["skills", "search", "pdf"])?.isInvalidated).toBe(false);
  },
);

test("RUN-005 cancelling a run invalidates its trace and its row, not every trace", async () => {
  vi.stubGlobal("fetch", (_input: string, init?: RequestInit) => {
    if (init?.method === "POST") return json({ run_id: RUN, note: CANCEL_NOTE }, 202);
    return json({ error: "not found" }, 404);
  });
  queryClient.setQueryData(["trace", RUN, "general", 0], { status: "running" });
  queryClient.setQueryData(["run", RUN], { run_id: RUN });
  queryClient.setQueryData(["trace", "other-run", "general", 0], { status: "running" });

  await render(
    <CancelRunControl runId={RUN} status="running" />,
    () => button("取消這次試跑") !== undefined,
  );
  await act(async () => button("取消這次試跑")?.click());
  await act(async () => button("確認取消")?.click());
  await waitFor(() => text().includes(CANCEL_NOTE));

  expect(queryClient.getQueryState(["trace", RUN, "general", 0])?.isInvalidated).toBe(true);
  expect(queryClient.getQueryState(["run", RUN])?.isInvalidated).toBe(true);
  expect(queryClient.getQueryState(["trace", "other-run", "general", 0])?.isInvalidated).toBe(
    false,
  );
});

test("04 丙-143(c): cancelling a run that needs login says so, not the raw server string", async () => {
  vi.stubGlobal("fetch", (_input: string, init?: RequestInit) => {
    if (init?.method === "POST") return json({ error: "not authenticated" }, 401);
    return json({ error: "not found" }, 404);
  });
  queryClient.setQueryData(["trace", RUN, "general", 0], { status: "running" });
  queryClient.setQueryData(["run", RUN], { run_id: RUN });

  await render(
    <CancelRunControl runId={RUN} status="running" />,
    () => button("取消這次試跑") !== undefined,
  );
  await act(async () => button("取消這次試跑")?.click());
  await act(async () => button("確認取消")?.click());
  await waitFor(() => text().includes("需要登入"));

  expect(text()).not.toContain("not authenticated");
});

test("04 丙-143(c): cancelling a run that already ended says so (409)", async () => {
  vi.stubGlobal("fetch", (_input: string, init?: RequestInit) => {
    if (init?.method === "POST") return json({ error: "already terminal" }, 409);
    return json({ error: "not found" }, 404);
  });
  queryClient.setQueryData(["trace", RUN, "general", 0], { status: "running" });
  queryClient.setQueryData(["run", RUN], { run_id: RUN });

  await render(
    <CancelRunControl runId={RUN} status="running" />,
    () => button("取消這次試跑") !== undefined,
  );
  await act(async () => button("取消這次試跑")?.click());
  await act(async () => button("確認取消")?.click());
  await waitFor(() => text().includes("已經結束"));
});

test.each(["network", "server", "unreadable receipt"] as const)(
  "a cancellation with %s uncertainty keeps its result unknown and refreshes the Run",
  async (failure) => {
    vi.stubGlobal("fetch", (_input: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        if (failure === "network") return Promise.reject(new Error("connection lost"));
        return failure === "server"
          ? json({ error: "cancel failed" }, 500)
          : json({ note: CANCEL_NOTE }, 202);
      }
      return json({ error: "not found" }, 404);
    });
    queryClient.setQueryData(["trace", RUN, "general", 0], { status: "running" });
    queryClient.setQueryData(["run", RUN], { run_id: RUN });
    queryClient.setQueryData(["trace", "other-run", "general", 0], { status: "running" });
    await render(
      <CancelRunControl runId={RUN} status="running" />,
      () => button("取消這次試跑") !== undefined,
    );
    await act(async () => button("取消這次試跑")!.click());
    await act(async () => button("確認取消")!.click());
    await waitFor(
      () => container.querySelector('[role="alert"]') !== null && button("確認取消") === undefined,
    );
    expect(text()).toContain("取消結果尚未確認");
    expect(text()).not.toContain("取消要求沒有送出");
    expect(text()).not.toContain(CANCEL_NOTE);
    expect(container.querySelector('[role="alert"]')?.parentElement?.tagName).not.toBe("P");
    expect(button("核對後仍要再次取消")).toBeDefined();
    expect(queryClient.getQueryState(["trace", RUN, "general", 0])?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(["run", RUN])?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(["trace", "other-run", "general", 0])?.isInvalidated).toBe(
      false,
    );
  },
);

test.each([undefined, "", "Cancellation requested"])(
  "an acknowledged cancellation with note %s always has a readable confirmation",
  async (note) => {
    vi.stubGlobal("fetch", () => json({ run_id: RUN, note }, 202));
    await render(
      <CancelRunControl runId={RUN} status="running" />,
      () => button("取消這次試跑") !== undefined,
    );
    await act(async () => button("取消這次試跑")!.click());
    await act(async () => button("確認取消")!.click());
    await waitFor(() => button("確認取消") === undefined);
    expect(text()).toContain("已送出取消要求。");
    expect(button("取消這次試跑")).toBeUndefined();
    expect(text()).not.toContain("Cancellation requested");
    expect(text()).not.toContain("取消結果尚未確認");
  },
);

test.each([
  ["running", "2026-08-17T09:00:00Z", true, false],
  ["running", "not-a-time", false, true],
  ["succeeded", "2026-08-17T09:00:00Z", false, false],
] as const)(
  "a %s Run with cancellation time %s shows recorded %s and action %s",
  async (status, cancelRequestedAt, recorded, actionable) => {
    await render(
      <CancelRunControl runId={RUN} status={status} cancelRequestedAt={cancelRequestedAt} />,
      () => true,
    );
    expect(text().includes("平台已收到取消要求")).toBe(recorded);
    expect(Boolean(button("取消這次試跑"))).toBe(actionable);
    expect(button("確認取消")).toBeUndefined();
  },
);

test("a run in a terminal status shows no cancel button and no confirm dialog", async () => {
  await render(<CancelRunControl runId={RUN} status="succeeded" />, () => true);

  expect(button("取消這次試跑")).toBeUndefined();
  expect(text()).not.toContain("確定要取消？");
});

test("CORE-007 cancelling a deletion request invalidates /me, so the badge goes away", async () => {
  const invalidated = vi.spyOn(queryClient, "invalidateQueries");
  stubAccountFetch((_input: string, init?: RequestInit) => {
    if (init?.method === "DELETE") return json({ cancelled: true });
    return json({
      ...SESSION,
      email: "t@example.com",
      display_name: "tester",
      deletion_requested_at: "2026-08-18T00:00:00Z",
      purge_after: "2026-09-17T00:00:00Z",
      deletion_scope: "purging destroys skills, versions, runs and downloads",
    });
  });
  await render(<WorkspaceAccount />, () => text().includes("刪除申請中"));
  invalidated.mockClear();

  await act(async () => button("取消刪除申請")?.click());
  await waitFor(() => text().includes("已取消"));

  expect(
    invalidated.mock.calls.map(([arg]) => arg?.queryKey),
    "cancelling a deletion did not invalidate /me — the page goes on showing 刪除申請中 " +
      "with a purge date for an account that is no longer being deleted",
  ).toContainEqual(["me"]);
  invalidated.mockRestore();
});

function stubDetailAsSignedIn(versions: unknown) {
  vi.stubGlobal("fetch", (input: string) => {
    const url = String(input).replace(/^https?:\/\/[^/]+/, "");
    const path = url.split("?")[0];
    if (path === "/me") return json({ ...SESSION });
    if (path === "/skills") return json({ skills: [], total: 0, limit: 100, truncated: false });
    if (path.endsWith("/versions")) return json(versions);
    if (path.startsWith("/api/skills/")) return json(skillDetail(SKILL, "PDF Summariser"));
    return json({ error: "not found" }, 404);
  });
}

const trialSectionAnswered = () =>
  text().includes("此小工具的測試題") || text().includes("這個小工具不在你的工作區");

test("丙-116 試跑 on a skill in your own workspace still links to its 測試題", async () => {
  stubDetailAsSignedIn(SKILL_VERSIONS);
  await render(<SkillDetail />, trialSectionAnswered);

  expect(text()).toContain("此小工具的測試題");
  expect(text()).not.toContain("這個小工具不在你的工作區");
});

test("丙-116 試跑 on somebody else's skill says so BEFORE the corridor, not after it", async () => {
  stubDetailAsSignedIn({ versions: [] });
  await render(<SkillDetail />, trialSectionAnswered);

  // Pinned whole: Prettier wraps this JSX text and joins the wrapped lines
  // with one space, so where the break lands decides whether a full-width
  // comma grows an extra space after it.
  expect(text()).toContain(
    "這個小工具不在你的工作區。測試題屬於工作區，所以測試題清單裡看不到它、建立表單的小工具選單也選不到它——要先複製一份，才會有屬於你的版本可以試跑。下方的「複製一份到你的工作區」就是那一步。",
  );
  expect(text()).toContain("選單也選不到它");
  expect(text()).not.toContain("此小工具的測試題");
});

test("丙-116 the one action that does work is a named section, not a bare button", async () => {
  stubDetailAsSignedIn({ versions: [] });
  await render(<SkillDetail />, trialSectionAnswered);

  const headings = Array.from(container.querySelectorAll("h2,h3")).map((h) => h.textContent);
  expect(headings).toContain("複製一份到你的工作區");
  expect(button("以這個小工具為起點建立我自己的")).not.toBeUndefined();
});

test("§2.12 第 6 條 activity with a run still going says how old it is and can be refreshed", async () => {
  const fetchSpy = vi.fn(() =>
    json({
      runs: [
        RUN_ROW,
        {
          ...RUN_ROW,
          run_id: "run-live",
          status: "running",
          finished_at: undefined,
          evaluation: { value: "not_evaluated", label: "未評估", note: "還在跑。" },
        },
      ],
    }),
  );
  vi.stubGlobal("fetch", fetchSpy);
  await render(<WorkspaceRuns />, () => text().includes("上次取得於"));

  const refresh = button("重新整理");
  expect(refresh, "no visible refresh control on a list with a running row").toBeTruthy();
  const freshness = refresh!.closest("p")!;
  expect(freshness.querySelector("time")).not.toBeNull();

  const before = fetchSpy.mock.calls.length;
  await act(async () => refresh!.click());
  await waitFor(() => fetchSpy.mock.calls.length > before);
});

test("§2.12 第 6 條 activity with nothing running carries no refresh control", async () => {
  vi.stubGlobal("fetch", () => json({ runs: [RUN_ROW] }));
  await render(<WorkspaceRuns />, () => text().includes("CSV 清理"));

  expect(button("重新整理")).toBeUndefined();
  expect(text()).not.toContain("上次取得於");
});

type BundleRouteOpts = {
  ownSkills?: Array<{ skill_id: string; embedded: unknown; versions?: unknown }>;
  bundles?: unknown[];
  overview?: unknown[];
  onCreate?: (body: Record<string, unknown>) => { body: unknown; status?: number };
  publication?: (name: string) => { body: unknown; status?: number };
  onExport?: (name: string) => { body: unknown; status?: number };
  onPublish?: (name: string, body: Record<string, unknown>) => { body: unknown; status?: number };
  onDelist?: (name: string) => { body: unknown; status?: number };
};

type BundleRequest = { path: string; method: string; body?: Record<string, unknown> };

function bundleRouteHandlers(opts: BundleRouteOpts) {
  return [
    (req: BundleRequest) =>
      req.path === "/skills" && req.method === "GET"
        ? json({
            skills: (opts.ownSkills ?? []).map((s) => ({
              skill_id: s.skill_id,
              name: "",
              summary: "",
              redistribution: "allowed",
              access_restriction: null,
              ...SCANNED,
            })),
            limit: 100,
            truncated: false,
            total: (opts.ownSkills ?? []).length,
          })
        : undefined,
    (req: BundleRequest) => {
      const match = req.path.match(/^\/api\/skills\/([^/]+)$/);
      if (!match || req.method !== "GET") return undefined;
      const found = (opts.ownSkills ?? []).find((s) => s.skill_id === match[1]);
      return found ? json(found.embedded) : json({ error: "not found" }, 404);
    },
    (req: BundleRequest) => {
      const match = req.path.match(/^\/skills\/([^/]+)\/versions$/);
      if (!match || req.method !== "GET") return undefined;
      const found = (opts.ownSkills ?? []).find((skill) => skill.skill_id === match[1]);
      return found?.versions ? json(found.versions) : json({ error: "not found" }, 404);
    },
    (req: BundleRequest) =>
      req.path === "/me/bundles" && req.method === "GET"
        ? json({ bundles: opts.bundles ?? [] })
        : undefined,
    (req: BundleRequest) => {
      if (req.path !== "/me/bundles/overview" || req.method !== "GET") return undefined;
      const latest = new Map<string, unknown>();
      for (const value of opts.bundles ?? []) {
        const version = value as { bundle: string };
        if (!latest.has(version.bundle)) latest.set(version.bundle, value);
      }
      const overview =
        opts.overview ??
        Array.from(latest, ([bundle, latestVersion]) => ({
          bundle,
          latest_version: latestVersion,
        }));
      return json({ bundles: overview });
    },
    (req: BundleRequest) => {
      if (req.path !== "/me/bundles" || req.method !== "POST") return undefined;
      const result = opts.onCreate?.(req.body ?? {}) ?? {
        body: { error: "not configured" },
        status: 500,
      };
      return json(result.body, result.status ?? 201);
    },
    (req: BundleRequest) => {
      const match = req.path.match(/^\/me\/bundles\/([^/]+)\/export$/);
      if (!match || req.method !== "POST") return undefined;
      const result = opts.onExport?.(match[1]) ?? {
        body: { error: "not configured" },
        status: 500,
      };
      return json(result.body, result.status ?? 201);
    },
    (req: BundleRequest) => {
      const match = req.path.match(/^\/me\/bundles\/([^/]+)\/publication$/);
      if (!match || req.method !== "GET") return undefined;
      const result = opts.publication?.(match[1]) ?? {
        body: { error: "not published" },
        status: 404,
      };
      return json(result.body, result.status ?? 200);
    },
    (req: BundleRequest) => {
      const match = req.path.match(/^\/me\/bundles\/([^/]+)\/publication$/);
      if (!match || req.method !== "POST") return undefined;
      const result = opts.onPublish?.(match[1], req.body ?? {}) ?? {
        body: { error: "not configured" },
        status: 500,
      };
      return json(result.body, result.status ?? 200);
    },
    (req: BundleRequest) => {
      const match = req.path.match(/^\/me\/bundles\/([^/]+)\/publication$/);
      if (!match || req.method !== "DELETE") return undefined;
      const result = opts.onDelist?.(match[1]) ?? {
        body: { error: "not configured" },
        status: 500,
      };
      return json(result.body, result.status ?? 200);
    },
  ];
}

function stubBundleRoutes(opts: BundleRouteOpts) {
  const calls: BundleRequest[] = [];
  const handlers = bundleRouteHandlers(opts);
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    const path = url.pathname;
    const method = init?.method ?? "GET";
    const body = init?.body
      ? (JSON.parse(String(init.body)) as Record<string, unknown>)
      : undefined;
    const req: BundleRequest = { path, method, body };
    calls.push(req);

    for (const handle of handlers) {
      const result = handle(req);
      if (result) return result;
    }
    return json({ error: "not found" }, 404);
  });
  return calls;
}

function bundleRow(bundle: string) {
  return {
    bundle,
    version: "1.0.0",
    description: "一組 PDF 工具",
    content_hash: "sha256:bundle-1",
    created_at: "2026-09-01T00:00:00Z",
    members: [
      {
        skill_id: SKILL,
        version_id: VERSION,
        name: "summariser",
        version_number: 2,
        content_hash: "sha256:aa",
      },
    ],
  };
}

test("PACK-018 Bundle 區塊列出既有 Bundle 的名稱、版本、說明與成員", async () => {
  stubBundleRoutes({
    bundles: [bundleRow("pdf-toolkit-list")],
    publication: () => ({ body: { error: "not published" }, status: 404 }),
  });
  await render(<BundleSection />, () => text().includes("pdf-toolkit-list"));

  expect(text()).toContain("v1.0.0");
  expect(text()).toContain("一組 PDF 工具");
  expect(text()).toContain("summariser v2");
});

test("PACK-018 匯出為 Plugin 成功後顯示下載連結，且揭露句在按鈕旁", async () => {
  stubBundleRoutes({
    bundles: [bundleRow("pdf-toolkit-export")],
    publication: () => ({ body: { error: "not published" }, status: 404 }),
    onExport: () => ({
      body: {
        artifact_id: ARTIFACT,
        file_name: "pdf-toolkit-1.0.0-plugin.zip",
        size_bytes: 10,
        content_hash: "sha256:x",
        expires_at: "2099-01-01T00:00:00Z",
        duplicate: false,
        content_url: "/downloads/33333333-3333-3333-3333-333333333333/content",
      },
    }),
  });
  await render(<BundleSection />, () => text().includes("pdf-toolkit-export"));

  expect(text()).toContain("Plugin 只含 Agent 小工具，不含 MCP 設定或宿主專屬元件。");

  await act(async () => button("匯出 v1.0.0 Plugin")?.click());
  await waitFor(() => text().includes("pdf-toolkit-1.0.0-plugin.zip"));

  const link = Array.from(container.querySelectorAll("a")).find((a) =>
    (a.textContent ?? "").includes("pdf-toolkit-1.0.0-plugin.zip"),
  );
  expect(link?.getAttribute("href")).toBe(
    "/downloads/33333333-3333-3333-3333-333333333333/content",
  );
});

test("PACK-018 尚未發佈時可以送出發佈，422 顯示伺服器的字串", async () => {
  stubBundleRoutes({
    ownSkills: [
      { skill_id: SKILL, embedded: skillDetail(SKILL, "summariser"), versions: SKILL_VERSIONS },
    ],
    bundles: [bundleRow("pdf-toolkit-422")],
    publication: () => ({ body: { error: "not published" }, status: 404 }),
    onPublish: () => ({
      body: { error: "Bundle 需要一段說明", reason: "description_missing" },
      status: 422,
    }),
  });
  await render(<BundleSection />, () => text().includes("pdf-toolkit-422"));
  await waitFor(() => button("首次發佈 v1.0.0")?.disabled === false);

  await act(async () => button("首次發佈 v1.0.0")?.click());
  await waitFor(() => text().includes("Bundle 需要一段說明"));
});

test("PACK-018 已發佈時顯示公開位址、狀態與撤回按鈕", async () => {
  const bundle = bundleRow("pdf-toolkit-published");
  stubBundleRoutes({
    bundles: [bundle],
    overview: [
      {
        bundle: bundle.bundle,
        latest_version: bundle,
        publication: {
          publisher: "acme-tools",
          name: "pdf-toolkit-published",
          address: "/p/acme-tools/pdf-toolkit-published",
          status: "published",
          status_changed_at: "2026-09-01T00:00:00Z",
          latest_release: {
            bundle_version: "1.0.0",
            content_hash: "sha256:bundle-1",
            released_at: "2026-09-01T00:00:00Z",
          },
          availability: { value: "available", label: "提供中", note: "" },
          acquisition: { available: true, note: "登入後可取得。" },
        },
      },
    ],
    publication: () => ({
      body: {
        kind: "bundle",
        publisher: "acme-tools",
        name: "pdf-toolkit-published",
        address: "/p/acme-tools/pdf-toolkit-published",
        status: "published",
        status_changed_at: "2026-09-01T00:00:00Z",
        releases: [
          {
            bundle_version: "1.0.0",
            content_hash: "sha256:bundle-1",
            released_at: "2026-09-01T00:00:00Z",
            rights_attested: false,
            findings: { errors: [], warnings: [], infos: [] },
          },
        ],
      },
    }),
  });
  await render(<BundleSection />, () => text().includes("pdf-toolkit-published"));

  await waitFor(() => text().includes("/p/acme-tools/pdf-toolkit-published"));
  expect(text()).toContain("已發佈");
  expect(button("撤回")).toBeDefined();
});

test("PACK-018 建立 Bundle Version 時，成員送出的是使用者明確選定的 version_id", async () => {
  const olderVersion = SKILL_VERSIONS.versions[1];
  const calls = stubBundleRoutes({
    bundles: [],
    ownSkills: [
      {
        skill_id: SKILL,
        embedded: skillDetail(SKILL, "Summariser"),
        versions: SKILL_VERSIONS,
      },
    ],
    onCreate: (body) => ({
      body: {
        bundle: body.name,
        version: body.version,
        description: body.description,
        content_hash: "sha256:new",
        created_at: "2026-09-11T00:00:00Z",
        members: [],
      },
    }),
  });
  await render(<BundleSection />, () => text().includes("Summariser"));

  const form = Array.from(container.querySelectorAll("form")).find((f) =>
    (f.textContent ?? "").includes("建立 Bundle Version"),
  )!;
  const [nameInput, versionInput] = Array.from(
    form.querySelectorAll('input:not([type="checkbox"])'),
  ) as HTMLInputElement[];
  const textarea = form.querySelector("textarea")!;
  const setValue = (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
    const proto =
      el instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  };
  await act(async () => {
    setValue(nameInput, "pdf-toolkit");
    setValue(versionInput, "1.0.0");
    setValue(textarea, "一組 PDF 工具");
  });
  const member = form.querySelector("select") as HTMLSelectElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(
      member,
      olderVersion.version_id,
    );
    member.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await waitFor(() => calls.some((c) => c.path === "/me/bundles" && c.method === "POST"));

  const created = calls.find((c) => c.path === "/me/bundles" && c.method === "POST")!;
  expect(created.body?.member_version_ids).toEqual([olderVersion.version_id]);
  expect(created.body?.name).toBe("pdf-toolkit");
});

function ownSkillWithTakedown(takedown?: Record<string, unknown>) {
  return {
    skills: [
      {
        skill_id: SKILL,
        name: "CSV 清理",
        summary: "整理 CSV。",
        redistribution: "allowed",
        ...SCANNED,
        ...(takedown ? { takedown } : {}),
      },
    ],
    limit: 100,
    total: 1,
    truncated: false,
  };
}

function stubTakedownPlatform(
  list: () => unknown,
  write?: (path: string, body: unknown) => Promise<Response>,
) {
  const writes: { path: string; body: unknown }[] = [];
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const path = String(input)
      .replace(/^https?:\/\/[^/]+/, "")
      .split("?")[0];
    if (path === "/me") return json(SESSION);
    if (init?.method === "POST") {
      const body = init.body ? JSON.parse(String(init.body)) : undefined;
      writes.push({ path, body });
      return write ? write(path, body) : Promise.resolve(new Response(null, { status: 204 }));
    }
    return json(list());
  });
  return writes;
}

const DAY = 24 * 60 * 60 * 1000;

test.each([
  {
    who: "the owner, within the restore window",
    by: "owner",
    untilFromNow: 10 * DAY,
    restorable: true,
    says: "恢復期限到",
  },
  {
    who: "the owner, past the restore window",
    by: "owner",
    untilFromNow: -DAY,
    restorable: false,
    says: "結束，不能再恢復上架",
  },
  {
    who: "an operator",
    by: "operator",
    untilFromNow: undefined,
    restorable: false,
    says: "只有營運者能恢復上架",
  },
] as const)(
  "a skill taken down by $who says who did it and offers a restore only when the owner may",
  async ({ by, untilFromNow, restorable, says }) => {
    const takenDownAt = new Date(Date.now() - DAY).toISOString();
    stubTakedownPlatform(() =>
      ownSkillWithTakedown({
        taken_down_at: takenDownAt,
        by,
        ...(untilFromNow === undefined
          ? {}
          : { restorable_until: new Date(Date.now() + untilFromNow).toISOString() }),
      }),
    );
    await render(<WorkspaceSkills />, () => text().includes("已下架"));
    await waitFor(() => text().includes(says));

    expect(button("恢復上架") !== undefined).toBe(restorable);
    expect(container.querySelector(`#skill-takedown-reason-${SKILL}`)).toBeNull();
  },
);

test("restoring the owner's own takedown posts the restore and rereads the list", async () => {
  let restored = false;
  const writes = stubTakedownPlatform(
    () =>
      ownSkillWithTakedown(
        restored
          ? undefined
          : {
              taken_down_at: new Date(Date.now() - DAY).toISOString(),
              by: "owner",
              restorable_until: new Date(Date.now() + 10 * DAY).toISOString(),
            },
      ),
    () => {
      restored = true;
      return Promise.resolve(new Response(null, { status: 204 }));
    },
  );
  await render(<WorkspaceSkills />, () => button("恢復上架") !== undefined);

  await act(async () => button("恢復上架")!.click());
  await waitFor(() => text().includes("已恢復上架「CSV 清理」"));

  expect(writes).toEqual([{ path: `/skills/${SKILL}/restore`, body: undefined }]);
  await waitFor(() => !text().includes("已下架"));
});

test.each([
  [403, "這次下架不能由你恢復：它是平台營運下架的，或已經超過 30 天的恢復期限。"],
  [409, "它已經不在下架狀態了；重新整理清單看看最新狀態。"],
])("a restore the platform refuses with %i says why", async (status, says) => {
  stubTakedownPlatform(
    () =>
      ownSkillWithTakedown({
        taken_down_at: new Date(Date.now() - DAY).toISOString(),
        by: "owner",
        restorable_until: new Date(Date.now() + 10 * DAY).toISOString(),
      }),
    () => json({ error: "only the owner's own takedown can be restored, within 30 days" }, status),
  );
  await render(<WorkspaceSkills />, () => button("恢復上架") !== undefined);

  await act(async () => button("恢復上架")!.click());
  await waitFor(() => text().includes(says));
});

test("taking a skill down needs a reason, says what survives, and posts the trimmed reason", async () => {
  const writes = stubTakedownPlatform(
    () => ownSkillWithTakedown(),
    () =>
      json({
        skill_id: SKILL,
        takedown_at: new Date().toISOString(),
        reason: "授權有疑慮",
        note: "removed from search",
      }),
  );
  await render(<WorkspaceSkills />, () => text().includes("CSV 清理"));
  await open("管理");

  expect(button("下架")?.disabled).toBe(true);
  const reason = container.querySelector<HTMLTextAreaElement>(`#skill-takedown-reason-${SKILL}`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
      reason,
      "  授權有疑慮  ",
    );
    reason.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(button("下架")?.disabled).toBe(false);

  await act(async () => button("下架")!.click());
  expect(text()).toContain("它仍留在你的資產庫");
  expect(writes).toHaveLength(0);
  await act(async () => button("確認下架")!.click());
  await waitFor(() => text().includes("已下架「CSV 清理」"));

  expect(writes).toEqual([{ path: `/skills/${SKILL}/takedown`, body: { reason: "授權有疑慮" } }]);
});

test.each([
  {
    name: "a different reason",
    value: "資料需要重新核對",
    confirmed: false,
    disabled: false,
    sent: "資料需要重新核對",
  },
  {
    name: "the same trimmed reason",
    value: "  授權有疑慮  ",
    confirmed: true,
    disabled: false,
    sent: "授權有疑慮",
  },
  { name: "a blank reason", value: "   ", confirmed: false, disabled: true, sent: null },
])("an owner takedown confirmation tracks $name", async ({ value, confirmed, disabled, sent }) => {
  const writes = stubTakedownPlatform(
    () => ownSkillWithTakedown(),
    (_path, body) =>
      json({
        skill_id: SKILL,
        takedown_at: "2026-11-10T00:00:00Z",
        reason: (body as { reason: string }).reason,
        note: "removed from search and from the fork path; the skill, its versions and their sources are retained, and existing forks and past runs are unaffected",
      }),
  );
  await render(<WorkspaceSkills />, () => text().includes("CSV 清理"));
  await open("管理");
  const reason = container.querySelector<HTMLTextAreaElement>(`#skill-takedown-reason-${SKILL}`)!;
  expect(container.querySelector(`label[for="${reason.id}"]`)?.textContent).toBe(
    "下架「CSV 清理」的理由",
  );
  const action = (label: string) =>
    Array.from(container.querySelectorAll("button")).find((item) => item.textContent === label);
  const setReason = async (next: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
        reason,
        next,
      );
      reason.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  await setReason("授權有疑慮");
  await act(async () => action("下架")!.click());
  expect(action("確認下架")).toBeDefined();
  expect(container.querySelector(`#skill-takedown-scope-${SKILL}`)?.textContent).toContain(
    "下架「CSV 清理」後",
  );
  reason.focus();
  await setReason(value);

  expect(Boolean(action("確認下架"))).toBe(confirmed);
  expect(action(confirmed ? "確認下架" : "下架")?.disabled).toBe(disabled);
  expect(document.activeElement).toBe(reason);
  expect(writes).toHaveLength(0);
  if (disabled) return;
  if (!confirmed) await act(async () => action("下架")!.click());
  expect(writes).toHaveLength(0);
  await act(async () => action("確認下架")!.click());
  await waitFor(() => text().includes("已下架「CSV 清理」"));
  expect(writes).toEqual([{ path: `/skills/${SKILL}/takedown`, body: { reason: sent } }]);
});

test("an owner takedown without its restore deadline is not accepted as a readable list", async () => {
  stubTakedownPlatform(() =>
    ownSkillWithTakedown({ taken_down_at: new Date().toISOString(), by: "owner" }),
  );
  await render(<WorkspaceSkills />, () => text().includes("暫時無法讀取資產庫內容"));

  expect(text()).not.toContain("CSV 清理");
});

test.each([false, true])(
  "credit statement guidance remains visible with entries=%s",
  async (populated) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("fetch", (input: string) => {
      const path = String(input)
        .replace(/^https?:\/\/[^/]+/, "")
        .split("?")[0];
      const { body, status } = platformResponse(path);
      if (path === "/me/credits/entries" && populated)
        return json(
          {
            ...(body as object),
            entries: [
              {
                id: "ad12bc34-ef56-4789-8abc-000000000001",
                kind: "debit",
                label: "試跑",
                delta_credits: -20,
                estimated: true,
                created_at: "2026-09-12T08:00:00Z",
              },
            ],
          },
          status,
        );
      return json(body, status);
    });
    await render(
      <WorkspaceAccount />,
      () => queryClient.getQueryState(queryKeys.creditStatement)?.status === "success",
    );
    await pollUntil(() => queryClient.isFetching() === 0, text, DEFAULT_WAIT_MS, {
      flushBeforeFirstCheck: true,
    });
    const section = container.querySelector('section[aria-label="點數紀錄"]')!;
    expect(section.textContent).toContain("這裡列的是真正扣掉與入帳的點數");
    expect(section.textContent).toContain("花了多少，以這裡為準。");
    expect(section.textContent).toContain("標示「估計」的那一筆");
    expect(section.querySelector('[data-role="caveat"]')?.textContent).toContain(
      "平台依統計上界扣的點數",
    );
    expect(section.textContent).not.toContain("目前沒有點數進出紀錄。");
    if (populated) {
      expect(section.textContent).toContain("-20 點");
      expect(section.querySelector(".badge")?.textContent).toBe("估計");
      expect(section.textContent).not.toContain("目前沒有可顯示的點數紀錄。");
    } else expect(section.textContent).toContain("目前沒有可顯示的點數紀錄。");
  },
);

test("a paused credit refresh does not present cached empty history as current", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let refreshed = false;
  const calls: Array<{ path: string; method: string }> = [];
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const path = String(input)
      .replace(/^https?:\/\/[^/]+/, "")
      .split("?")[0]!;
    calls.push({ path, method: init?.method ?? "GET" });
    if (path === "/me/credits") {
      return json({ ...BALANCE, balance_credits: refreshed ? 100 : 120 });
    }
    if (path === "/me/credits/entries") {
      return json(
        refreshed
          ? {
              entries: [
                {
                  id: "c6666666-6666-4666-8666-666666666666",
                  kind: "debit",
                  label: "恢復後的點數紀錄",
                  delta_credits: -20,
                  estimated: false,
                  created_at: "2026-09-12T08:00:00Z",
                },
              ],
              note: CREDIT_STATEMENT.note,
            }
          : CREDIT_STATEMENT,
      );
    }
    return json(platformResponse(path).body);
  });

  await render(<WorkspaceAccount />, () => text().includes("目前沒有可顯示的點數紀錄。"));
  expect(text()).toContain("目前餘額 120 點");
  expect(text()).toContain("花了多少，以這裡為準。");

  onlineManager.setOnline(false);
  await act(async () => {
    await Promise.all([
      queryClient.refetchQueries({ queryKey: queryKeys.credits }),
      queryClient.refetchQueries({ queryKey: queryKeys.creditStatement }),
    ]);
  });
  await pollUntil(
    () =>
      queryClient.getQueryState(queryKeys.credits)?.fetchStatus === "paused" &&
      queryClient.getQueryState(queryKeys.creditStatement)?.fetchStatus === "paused",
    () => text(),
    DEFAULT_WAIT_MS,
    { flushBeforeFirstCheck: true },
  );
  await waitFor(
    () =>
      container.querySelectorAll("[data-loading]").length >= 2 &&
      text().includes("等待連線以讀取點數紀錄；恢復連線後會繼續讀取。"),
  );

  expect(text()).toContain("上次取得的餘額 120 點");
  expect(text()).not.toContain("目前沒有可顯示的點數紀錄。");
  expect(text()).not.toContain("花了多少，以這裡為準。");
  expect(container.querySelectorAll("[data-loading] .loading-skeleton")).toHaveLength(0);
  expect(calls.some((call) => call.method !== "GET")).toBe(false);

  refreshed = true;
  await act(async () => onlineManager.setOnline(true));
  await waitFor(
    () =>
      text().includes("目前餘額 100 點") &&
      text().includes("恢復後的點數紀錄") &&
      !text().includes("等待連線以讀取點數紀錄；恢復連線後會繼續讀取。"),
  );
  expect(text()).toContain("-20 點");
  expect(text()).toContain("花了多少，以這裡為準。");
  expect(calls.filter((call) => call.path === "/me/credits").length).toBeGreaterThanOrEqual(2);
  expect(calls.filter((call) => call.path === "/me/credits/entries").length).toBeGreaterThanOrEqual(
    2,
  );
  expect(calls.some((call) => call.method !== "GET")).toBe(false);
});

test("offline account reads wait for the account request before showing its details", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const calls: Array<{ path: string; method: string }> = [];
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const path = String(input)
      .replace(/^https?:\/\/[^/]+/, "")
      .split("?")[0]!;
    calls.push({ path, method: init?.method ?? "GET" });
    return json(platformResponse(path).body);
  });
  onlineManager.setOnline(false);

  await render(
    <WorkspaceAccount />,
    () => queryClient.getQueryState(queryKeys.me)?.fetchStatus === "paused",
  );

  const waiting = "等待連線以讀取帳號資料；恢復連線後會繼續讀取。";
  expect(text()).toContain(waiting);
  expect(container.querySelector("[data-loading] .loading-skeleton")).toBeNull();
  expect(calls).toEqual([]);

  await act(async () => onlineManager.setOnline(true));
  await waitFor(
    () =>
      queryClient.getQueryState(queryKeys.me)?.status === "success" &&
      text().includes(SESSION.email) &&
      !text().includes(waiting),
  );
  expect(text()).toContain(SESSION.email);
  expect(text()).not.toContain(waiting);
  expect(calls.filter((call) => call.path === "/me")).toHaveLength(1);
  expect(calls.some((call) => call.method !== "GET")).toBe(false);
});

test("a paused account refresh does not claim there is no deletion request", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const noDeletion = { ...SESSION, deletion_requested_at: null, purge_after: null };
  const calls: Array<{ path: string; method: string }> = [];
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const path = String(input)
      .replace(/^https?:\/\/[^/]+/, "")
      .split("?")[0]!;
    calls.push({ path, method: init?.method ?? "GET" });
    return json(path === "/me" ? noDeletion : platformResponse(path).body);
  });
  await render(<WorkspaceAccount />, () => text().includes("目前沒有刪除申請。"));
  expect(text()).toContain("目前沒有刪除申請。");
  expect(calls.filter((call) => call.path === "/me")).toHaveLength(1);

  onlineManager.setOnline(false);
  await act(async () => queryClient.refetchQueries({ queryKey: queryKeys.me }));
  const waiting = "等待連線以確認最新帳號狀態；恢復連線後會繼續讀取。";
  await waitFor(() => text().includes(waiting));
  expect(queryClient.getQueryState(queryKeys.me)?.fetchStatus).toBe("paused");
  expect(text()).toContain(waiting);
  expect(text()).not.toContain("目前沒有刪除申請。");
  expect(calls.filter((call) => call.method !== "GET")).toHaveLength(0);

  await act(async () => onlineManager.setOnline(true));
  await waitFor(
    () =>
      !queryClient.isFetching({ queryKey: queryKeys.me }) && text().includes("目前沒有刪除申請。"),
  );
  expect(calls.filter((call) => call.path === "/me")).toHaveLength(2);
  expect(text()).toContain("目前沒有刪除申請。");
});

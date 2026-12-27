import { Link } from "@tanstack/react-router";
import {
  canKeepLoadedFindings,
  useDispatchStatus,
  useExposureQueue,
  usePlatformAgentFindings,
  usePlatformAgentProposals,
  type DispatchStatus,
} from "../admin.service";
import { dispatchState } from "../admin.model";
import { Timestamp } from "../../../shared/ui/Timestamp";
import { AdminPage } from "../components/AdminPage";
import "./AdminHome.page.css";

function priorityText(value: string | undefined, error: Error | null, paused: boolean): string {
  if (error) return "無法取得";
  return value ?? (paused ? "等待連線…" : "讀取中");
}

function dispatchPriority(status: DispatchStatus | undefined, error: Error | null) {
  if (!status || error) return undefined;
  const state = dispatchState(status);
  if (state === "stopped") return { label: "停止派送", tone: "halt" };
  if (state === "partial") {
    return { label: `仍在派送；${status.halts.length} 個煞車`, tone: "pending" };
  }
  return { label: "正在派送", tone: undefined };
}

function findingPriorityRead(findings: ReturnType<typeof usePlatformAgentFindings>) {
  const error = canKeepLoadedFindings(findings.error, findings.isFetchNextPageError)
    ? null
    : findings.error;
  return { error, data: error ? undefined : findings.data };
}

function PrioritySummary({
  dispatch,
  proposals,
  findingCount,
  exposure,
  loaded,
  fetching,
  paused,
}: {
  dispatch: ReturnType<typeof dispatchPriority>;
  proposals: ReturnType<typeof usePlatformAgentProposals>["data"];
  findingCount: number;
  exposure: ReturnType<typeof useExposureQueue>["data"];
  loaded: number;
  fetching: boolean;
  paused: boolean;
}) {
  if (paused)
    return (
      <p className="admin-home-summary" role="status" aria-busy="false">
        等待連線以確認後台狀態；恢復連線後會繼續讀取。
      </p>
    );
  if (loaded !== 4) return null;
  const attention = [
    Boolean(dispatch?.tone),
    (proposals?.total ?? 0) > 0,
    findingCount > 0,
    (exposure?.publications.length ?? 0) > 0,
  ].filter(Boolean).length;
  return (
    <p className="admin-home-summary" role="status" aria-busy={fetching}>
      {fetching
        ? "正在更新四項狀態；完成後再判斷是否有待處理事項。"
        : attention > 0
          ? `目前有 ${attention} 類狀態需留意。`
          : "這四項目前沒有需留意的狀態。"}
    </p>
  );
}

function usePriorityReads() {
  const dispatch = useDispatchStatus();
  const proposals = usePlatformAgentProposals();
  const findings = usePlatformAgentFindings();
  const exposure = useExposureQueue();
  const dispatchSummary = dispatchPriority(dispatch.data, dispatch.error);
  const { error: findingReadError, data: readableFindings } = findingPriorityRead(findings);
  const findingCount = readableFindings
    ? readableFindings.pages[0].counts.open + readableFindings.pages[0].counts.acknowledged
    : 0;
  const fetching =
    dispatch.isFetching || proposals.isFetching || findings.isFetching || exposure.isFetching;
  const paused =
    dispatch.fetchStatus === "paused" ||
    proposals.fetchStatus === "paused" ||
    findings.fetchStatus === "paused" ||
    exposure.fetchStatus === "paused";
  const busy = fetching || paused;
  const failures = [dispatch.error, proposals.error, findingReadError, exposure.error].filter(
    Boolean,
  ).length;
  const availableAt = [
    dispatch,
    proposals,
    exposure,
    { data: readableFindings, error: findingReadError, dataUpdatedAt: findings.dataUpdatedAt },
  ]
    .filter((read) => read.data && !read.error)
    .map((read) => read.dataUpdatedAt);
  return {
    dispatch,
    proposals,
    findings,
    exposure,
    dispatchSummary,
    findingReadError,
    readableFindings,
    findingCount,
    fetching,
    paused,
    busy,
    failures,
    availableAt,
  };
}

function PriorityNotices({ failures, availableAt }: { failures: number; availableAt: number[] }) {
  return (
    <>
      {failures > 0 && (
        <p role="alert" className="notice notice-warning">
          {failures} 項狀態無法取得；請重新整理後再判斷是否還有待處理事項。
        </p>
      )}
      {availableAt.length > 0 && (
        <p className="note">
          已取得 {availableAt.length}/4 項狀態；其中最早取得於{" "}
          <Timestamp at={new Date(Math.min(...availableAt)).toISOString()} relative />。
        </p>
      )}
    </>
  );
}

function Priorities() {
  const {
    dispatch,
    proposals,
    findings,
    exposure,
    dispatchSummary,
    findingReadError,
    readableFindings,
    findingCount,
    fetching,
    paused,
    busy,
    failures,
    availableAt,
  } = usePriorityReads();

  return (
    <section className="admin-home-priorities" aria-label="目前需留意">
      <header>
        <h2>目前需留意</h2>
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            void Promise.all([
              dispatch.refetch(),
              proposals.refetch(),
              findings.refetch(),
              exposure.refetch(),
            ])
          }
        >
          {paused ? "等待連線…" : fetching ? "更新中…" : "重新整理狀態"}
        </button>
      </header>
      <PrioritySummary
        dispatch={dispatchSummary}
        proposals={proposals.data}
        findingCount={findingCount}
        exposure={exposure.data}
        loaded={availableAt.length}
        fetching={fetching}
        paused={paused}
      />
      <PriorityNotices failures={failures} availableAt={availableAt} />
      <div className="admin-home-priority-list">
        <Link
          to="/admin/dispatch"
          className="admin-home-priority"
          data-state={dispatchSummary?.tone}
        >
          <span>派送狀態</span>
          <strong>
            {priorityText(
              dispatchSummary?.label,
              dispatch.error,
              dispatch.fetchStatus === "paused",
            )}
          </strong>
        </Link>
        <Link
          to="/admin/agents"
          search={{}}
          hash="admin-agent-proposals"
          className="admin-home-priority"
          data-state={
            !proposals.error && proposals.data && proposals.data.total > 0 ? "pending" : undefined
          }
        >
          <span>平台 Agent 提案</span>
          <strong>
            {priorityText(
              proposals.data && `${proposals.data.total} 件待核准`,
              proposals.error,
              proposals.fetchStatus === "paused",
            )}
          </strong>
        </Link>
        <Link
          to="/admin/agents"
          search={{}}
          hash="admin-agent-findings"
          className="admin-home-priority"
          data-state={findingCount > 0 ? "pending" : undefined}
        >
          <span>平台 Agent 待辦</span>
          <strong>
            {priorityText(
              readableFindings && `${findingCount} 件待辦`,
              findingReadError,
              findings.fetchStatus === "paused",
            )}
          </strong>
        </Link>
        <Link
          to="/admin/exposure"
          search={{}}
          className="admin-home-priority"
          data-state={
            !exposure.error && exposure.data && exposure.data.publications.length > 0
              ? "pending"
              : undefined
          }
        >
          <span>曝光審核</span>
          <strong>
            {priorityText(
              exposure.data && `${exposure.data.publications.length} 件待審`,
              exposure.error,
              exposure.fetchStatus === "paused",
            )}
          </strong>
        </Link>
      </div>
    </section>
  );
}

export function AdminHome() {
  return (
    <AdminPage
      heading="營運後台"
      lede="先確認派送與待處理事項，再依工作目的進入平台治理或日常營運。"
    >
      <Priorities />
      <div className="admin-home-sections">
        <GovernanceSection />
        <OperationsSection />
      </div>
    </AdminPage>
  );
}

function GovernanceSection() {
  return (
    <section className="admin-home-section">
      <header>
        <p className="admin-home-eyebrow">Governing · Decisions</p>
        <h2>存取、內容與曝光</h2>
        <p className="note">處理成員資格、內容限制與公開目錄的准入。</p>
      </header>
      <ul className="admin-home-list">
        <li>
          <div>
            <Link to="/admin/accounts">
              <strong>帳號與點數</strong>
            </Link>
            <p className="note">用 email 找帳號，看餘額與分錄，授予點數。</p>
          </div>
        </li>
        <li>
          <div>
            <Link to="/admin/skills" search={{}}>
              <strong>小工具治理</strong>
            </Link>
            <p className="note">找任何工作區的小工具，設定受限展示、再散布判定或下架。</p>
          </div>
        </li>
        <li>
          <div>
            <Link to="/admin/rosters">
              <strong>名冊</strong>
            </Link>
            <p className="note">目前生效的 operator 名冊與封測名單，唯讀。</p>
          </div>
        </li>
        <li>
          <div>
            <Link to="/admin/exposure" search={{}}>
              <strong>曝光審核</strong>
            </Link>
            <p className="note">審核發佈物的最新 Release，決定要不要讓它出現在搜尋與目錄裡。</p>
          </div>
        </li>
      </ul>
    </section>
  );
}

function OperationsSection() {
  return (
    <section className="admin-home-section">
      <header>
        <p className="admin-home-eyebrow">Conducting · Operations</p>
        <h2>派送、稽核與成本</h2>
        <p className="note">監看平台執行狀態、操作紀錄與資源使用。</p>
      </header>
      <ul className="admin-home-list">
        <li>
          <div>
            <Link to="/admin/dispatch">
              <strong>派送煞車</strong>
            </Link>
            <p className="note">看平台有沒有在派送新的試跑紀錄，宣告或解除煞車。</p>
          </div>
        </li>
        <li>
          <div>
            <Link to="/admin/audit-log">
              <strong>動作紀錄</strong>
            </Link>
            <p className="note">人員、平台 Agent 與平台自動執行的動作，包括查詢帳號與點數。</p>
          </div>
        </li>
        <li>
          <div>
            <Link to="/admin/model-budgets">
              <strong>模型呼叫逾時</strong>
            </Link>
            <p className="note">每一種模型呼叫最多可以跑多久，上限由程式決定。</p>
          </div>
        </li>
        <li>
          <div>
            <Link to="/admin/cost-statistics">
              <strong>成本統計</strong>
            </Link>
            <p className="note">每一種模型與沙箱呼叫最新的成本分布，不含使用者維度。</p>
          </div>
        </li>
        <li>
          <div>
            <Link to="/admin/trends" search={{}}>
              <strong>趨勢</strong>
            </Link>
            <p className="note">成本、點數、試跑紀錄與 operator 動作的每日走勢，只有彙總。</p>
          </div>
        </li>
        <li>
          <div>
            <Link to="/admin/agents" search={{}}>
              <strong>平台 Agent</strong>
            </Link>
            <p className="note">
              最近的維運日報、每次執行的步驟與花費，以及每個 Agent 的啟停、每日花費上限與全域煞車。
            </p>
          </div>
        </li>
        <li>
          <div>
            <Link to="/admin/settings">
              <strong>平台設定</strong>
            </Link>
            <p className="note">調整評審團開關與對話回答輪數，查看目前生效的平台政策。</p>
          </div>
        </li>
        <li>
          <div>
            <Link to="/admin/graders">
              <strong>平台評分器</strong>
            </Link>
            <p className="note">每個 Workspace 都能選用的 Prompt 評分器，修改存成新版本。</p>
          </div>
        </li>
      </ul>
    </section>
  );
}

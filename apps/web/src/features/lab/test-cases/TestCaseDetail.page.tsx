import { Loading } from "../../../shared/ui/Loading";
import { PageReadFailure, ReadFailure } from "../../../shared/ui/LoginRequired";
import { useCallback, useRef, useState, type ReactNode } from "react";
import { Link, useBlocker, useParams, useSearch } from "@tanstack/react-router";
import { ApiError, canRetainLoadedPage, isTransientReadFailure } from "../../../core/api/client";
import type { SkillVersionSummary } from "../../../core/api/types";
import { useDeleteTestCase, useTestCase } from "../testcases.service";
import { useRuns } from "../../runs";
import { RunHistory } from "./components/RunHistory";
import { DeleteTestCase, TestCaseDeletionResult } from "./components/DeleteTestCase";
import { PromptForm } from "./components/PromptForm";
import { SimulatedUserForm } from "./components/SimulatedUserForm";
import { CriteriaSection } from "./components/CriteriaSection";
import { RubricSection } from "./components/RubricSection";
import { DatasetSection } from "./components/DatasetSection";
import { DraftRegistrationContext, type DraftRegistration } from "./components/TestCaseDraftGuard";
import { SkillWorkspaceNav, useSkillDetail, useSkillVersions } from "../../skill";
import { useContinuationFocus } from "../../../shared/ui/useContinuationFocus";
import "./TestCaseDetail.page.css";

const draftWarning = "有尚未儲存或確認的測試題變更。離開後，本頁未儲存的輸入不會保留。仍要離開？";

export function TestCaseDraftGuard({ children }: { children: ReactNode }) {
  const dirtyFields = useRef(new Set<string>());
  const register = useCallback<DraftRegistration>((fieldId, dirty) => {
    if (dirty) dirtyFields.current.add(fieldId);
    else dirtyFields.current.delete(fieldId);
  }, []);
  const enableBeforeUnload = useCallback(() => dirtyFields.current.size > 0, []);
  const shouldBlockFn = useCallback(
    ({ current, next }: { current: { pathname: string }; next: { pathname: string } }) => {
      if (current.pathname === next.pathname || dirtyFields.current.size === 0) return false;
      if (window.confirm(draftWarning)) return false;
      const firstDirtyField = [...dirtyFields.current]
        .map((fieldId) => document.getElementById(fieldId))
        .filter((field): field is HTMLElement => field instanceof HTMLElement)
        .sort((left, right) =>
          left.compareDocumentPosition(right) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
        )[0];
      firstDirtyField?.focus();
      firstDirtyField?.scrollIntoView?.({ block: "center" });
      return true;
    },
    [],
  );

  useBlocker({ shouldBlockFn, enableBeforeUnload, withResolver: false });

  return (
    <DraftRegistrationContext.Provider value={register}>
      {children}
    </DraftRegistrationContext.Provider>
  );
}

function TestCaseHeader({ name }: { name: string }) {
  return (
    <header className="test-case-header">
      <p className="page-eyebrow">Evaluation workbench</p>
      <h1>{name}</h1>
      <p>在同一個小工具與 Version 脈絡裡維護驗證設計、試跑與歷史證據。</p>
      <p>
        <a tabIndex={0} href="#test-case-next-step-title">
          前往試跑前確認
        </a>
      </p>
    </header>
  );
}

export function TestCaseDetail() {
  const { testCaseId } = useParams({ from: "/lab/test-cases/$testCaseId" });
  const { version } = useSearch({ from: "/lab/test-cases/$testCaseId" });
  return <TestCaseWorkspace key={testCaseId} testCaseId={testCaseId} version={version} />;
}

function TestCaseWorkspace({ testCaseId, version }: { testCaseId: string; version?: string }) {
  const testCase = useTestCase(testCaseId);
  const runs = useRuns({ testCaseId });
  const skillId = testCase.data?.skill_id ?? "";
  const skill = useSkillDetail(skillId);
  const versions = useSkillVersions(skillId);
  const { remove, result: deletionResult, confirm } = useTestCaseDeletion(testCaseId, testCase);
  if (remove.isSuccess) return deletionResult;

  if (testCase.isPending)
    return (
      <>
        {deletionResult}
        <Loading what="測試題" paused={testCase.fetchStatus === "paused"} />
      </>
    );
  if (!testCase.data || (testCase.error && !isTransientReadFailure(testCase.error)))
    return (
      <>
        {deletionResult}
        <TestCaseReadFailure query={testCase} />
      </>
    );

  const history = readableRunHistory(runs);
  const lastMatchingRun = history.find(
    (run) => run.skill_id === skillId && run.test_case_id === testCaseId,
  );
  const requestedVersion = version ?? lastMatchingRun?.skill_version_id;
  const selectedVersion = versions.error
    ? undefined
    : versions.data?.versions?.find((candidate) => candidate.version_id === requestedVersion);
  const versionSource = version ? "url" : lastMatchingRun ? "run" : "none";

  return (
    <TestCaseDraftGuard>
      <>
        {deletionResult}
        {testCase.error && <TestCaseReadFailure query={testCase} preserved />}
        <section
          className="test-case-detail-page"
          hidden={Boolean(testCase.error)}
          inert={Boolean(testCase.error)}
        >
          <TestCaseHeader name={testCase.data.name} />
          <SkillWorkspaceNav
            skillId={skillId}
            versionId={selectedVersion?.version_id}
            testCaseId={testCaseId}
          />
          <TestCaseContext
            testCaseName={testCase.data.name}
            testCaseId={testCaseId}
            skillId={skillId}
            skill={skill}
            versions={versions}
            requestedVersion={requestedVersion}
            selectedVersion={selectedVersion}
            versionSource={versionSource}
            runsPending={runs.isPending}
            runsError={runs.error}
          />
          <div className="test-case-detail-layout">
            <div className="test-case-design">
              <section className="test-case-work-panel" aria-label="任務提示設計">
                <PromptForm testCase={testCase.data} />
              </section>
              <section className="test-case-work-panel" aria-label="模擬使用者設計">
                <SimulatedUserForm testCase={testCase.data} />
              </section>
              <section className="test-case-work-panel" aria-label="驗收與評分設計">
                <CriteriaSection testCase={testCase.data} />
                <RubricSection testCase={testCase.data} />
              </section>
            </div>
            <aside className="test-case-detail-rail" aria-label="測試資料與下一步">
              <section className="test-case-work-panel" aria-label="測試資料">
                <DatasetSection testCaseId={testCaseId} versionId={selectedVersion?.version_id} />
              </section>
              <section className="test-case-next-step" aria-labelledby="test-case-next-step-title">
                <p className="page-eyebrow">Ready to validate</p>
                <h2 id="test-case-next-step-title" tabIndex={-1}>
                  下一步：試跑這個驗證設計
                </h2>
                <p>
                  <Link
                    className="action"
                    tabIndex={0}
                    to="/skills/$skillId/test-cases/$testCaseId/runs/new"
                    params={{ skillId, testCaseId }}
                    search={{ version: selectedVersion?.version_id }}
                  >
                    {selectedVersion ? "用這個版本試跑" : "選擇 Version 並確認權限"}
                  </Link>
                </p>
                <p className="note" data-role="evidence">
                  開始試跑前會再次顯示權限摘要並要求確認。
                </p>
              </section>
            </aside>
          </div>
          <section className="test-case-history-panel" aria-label="執行歷史">
            <RunHistory runs={runs} history={history} />
          </section>
          <section className="test-case-danger-panel" aria-label="刪除測試題">
            <DeleteTestCase
              testCaseId={testCaseId}
              name={testCase.data.name}
              remove={remove}
              onDelete={confirm}
              checking={testCase.fetchStatus !== "idle"}
            />
          </section>
        </section>
      </>
    </TestCaseDraftGuard>
  );
}

function useTestCaseDeletion(testCaseId: string, testCase: ReturnType<typeof useTestCase>) {
  const remove = useDeleteTestCase(testCaseId);
  const [request, setRequest] = useState(0);
  const resultRef = useRef<HTMLElement>(null);
  useContinuationFocus(
    request ? String(request) : undefined,
    !remove.isPending && (remove.isSuccess || Boolean(remove.error)),
    resultRef,
  );
  return {
    remove,
    result: (
      <TestCaseDeletionResult
        name={testCase.data?.name ?? "這個測試題"}
        remove={remove}
        resultRef={resultRef}
        verificationPaused={testCase.fetchStatus === "paused"}
      />
    ),
    confirm: () => {
      setRequest((current) => current + 1);
      remove.mutate();
    },
  };
}

function TestCaseContext({
  testCaseName,
  testCaseId,
  skillId,
  skill,
  versions,
  requestedVersion,
  selectedVersion,
  versionSource,
  runsPending,
  runsError,
}: {
  testCaseName: string;
  testCaseId: string;
  skillId: string;
  skill: ReturnType<typeof useSkillDetail>;
  versions: ReturnType<typeof useSkillVersions>;
  requestedVersion: string | undefined;
  selectedVersion: SkillVersionSummary | undefined;
  versionSource: "url" | "run" | "none";
  runsPending: boolean;
  runsError: Error | null;
}) {
  const versionState = versionStateFor({
    requestedVersion,
    runsPending,
    runsError,
    versions,
    selectedVersion,
  });

  return (
    <section
      className="download-item test-case-context"
      aria-labelledby="test-case-context-title"
      data-role="test-case-context"
    >
      <h2 id="test-case-context-title" tabIndex={-1}>
        目前驗證脈絡
      </h2>
      <dl className="test-case-context-facts">
        <div>
          <dt>小工具</dt>
          <dd>
            <Link to="/skills/$skillId" params={{ skillId }}>
              {skill.error
                ? "名稱讀取失敗"
                : (skill.data?.name ?? (skill.isPending ? "讀取中…" : "這個小工具"))}
            </Link>
          </dd>
        </div>
        <div>
          <dt>Version</dt>
          <dd>
            {selectedVersion ? (
              <>
                <Link
                  to="/skills/$skillId/versions/$versionId"
                  params={{ skillId, versionId: selectedVersion.version_id }}
                >
                  v{selectedVersion.version_number}
                </Link>{" "}
                <span className="badge">
                  {versionSource === "url" ? "由這個網址選定" : "沿用最近一次試跑紀錄"}
                </span>
              </>
            ) : (
              <span
                role={
                  requestedVersion && !versions.isPending && !versions.error ? "alert" : "status"
                }
              >
                {versionState}
              </span>
            )}
          </dd>
        </div>
        <div>
          <dt>測試題</dt>
          <dd>
            <Link
              to="/lab/test-cases/$testCaseId"
              params={{ testCaseId }}
              search={{ version: selectedVersion?.version_id }}
              aria-current="page"
            >
              {testCaseName}
            </Link>
          </dd>
        </div>
      </dl>
      <ReadFailure
        error={skill.error}
        what="這個小工具"
        retry={() => void skill.refetch()}
        retrying={skill.isFetching}
        paused={skill.fetchStatus === "paused"}
        focusTarget="test-case-context-title"
      />
      <ReadFailure
        error={versions.error}
        what="Version 清單"
        retry={() => void versions.refetch()}
        retrying={versions.isFetching}
        paused={versions.fetchStatus === "paused"}
        focusTarget="test-case-context-title"
      />
      <p className="test-case-context-return">
        <Link
          to="/lab/test-cases"
          search={{ skill: skillId, version: selectedVersion?.version_id }}
        >
          回到這個小工具的測試題列表
        </Link>
      </p>
    </section>
  );
}

function versionStateFor({
  requestedVersion,
  runsPending,
  runsError,
  versions,
  selectedVersion,
}: {
  requestedVersion: string | undefined;
  runsPending: boolean;
  runsError: Error | null;
  versions: ReturnType<typeof useSkillVersions>;
  selectedVersion: SkillVersionSummary | undefined;
}) {
  if (!requestedVersion) {
    if (runsPending) return "正在確認最近使用的 Version…";
    if (runsError) return "最近使用的 Version 無法確認";
    return "尚未選擇 Version";
  }
  if (versions.isPending) return "正在確認這個 Version…";
  if (versions.error) return "Version 資訊讀取失敗";
  if (!selectedVersion) return "這個 Version 不屬於目前的小工具";
  return null;
}

function TestCaseReadFailure({
  query,
  preserved = false,
}: {
  query: ReturnType<typeof useTestCase>;
  preserved?: boolean;
}) {
  const missing = query.error instanceof ApiError && query.error.status === 404;
  return (
    <PageReadFailure
      heading="測試題"
      error={query.error ?? new Error()}
      what="測試題"
      retry={missing ? undefined : () => void query.refetch()}
      retrying={query.isFetching}
      paused={query.fetchStatus === "paused"}
    >
      {missing ? (
        <p role="alert">找不到這個測試題。</p>
      ) : preserved ? (
        <p role="alert">暫時無法讀取測試題。目前無法確認最新內容，輸入已保留，請先再試一次。</p>
      ) : undefined}
    </PageReadFailure>
  );
}

function readableRunHistory(runs: ReturnType<typeof useRuns>) {
  if (runs.error && !canRetainLoadedPage(runs.error, runs.isFetchNextPageError)) return [];
  return runs.data?.pages.flatMap((page) => page.runs) ?? [];
}

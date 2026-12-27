import { Loading } from "../../../shared/ui/Loading";
import { LoginRequired, ReadFailure } from "../../../shared/ui/LoginRequired";
import { unauthenticated } from "../../../shared/ui/LoginRequired.model";
import { useMe } from "../../../core/session/me.service";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useConfirmAndStartRun, usePreflight } from "../lab.service";
import { useSkillDetail, useSkillVersions } from "../../skill";
import { useTestCase } from "../testcases.service";
import { PreflightShell } from "./components/PreflightShell";
import { PreflightFacts } from "./components/PreflightFacts";
import { RunStartControl, RunStartOutcome } from "./components/RunStartControl";
import { ApiError } from "../../../core/api/client";
import { NOT_INVITED_SENTENCE, runCeilingCredits } from "./preflight.model";
import "./RunPreflight.page.css";

type RunPreflightParams = { skillId?: string; testCaseId?: string };
type RunPreflightSearch = { version?: string; against?: string };
type PreflightProps = {
  skill: string;
  linkedVersion: string;
  testCase: string;
  against?: string;
};

export function RunPreflight() {
  const { skillId = "", testCaseId = "" } = useParams({
    strict: false,
  }) as RunPreflightParams;
  const { version = "", against } = useSearch({
    strict: false,
  }) as RunPreflightSearch;
  const skill = skillId.toLowerCase();
  const testCase = testCaseId.toLowerCase();
  const linkedVersion = version.toLowerCase();
  return (
    <Preflight
      key={`${skill}|${testCase}`}
      skill={skill}
      linkedVersion={linkedVersion}
      testCase={testCase}
      against={against}
    />
  );
}

function PreflightReadFailure({ preflight }: { preflight: ReturnType<typeof usePreflight> }) {
  if (preflight.error instanceof ApiError && preflight.error.status === 403)
    return <p role="alert">{NOT_INVITED_SENTENCE}</p>;
  if (preflight.error instanceof ApiError && preflight.error.status === 404)
    return (
      <p role="alert">
        找不到這個小工具版本或測試題，可能已被刪除；重新讀取也不會出現。
        <Link to="/lab/test-cases">回到測試題清單</Link>
      </p>
    );
  return (
    <ReadFailure
      error={preflight.error}
      what="權限摘要"
      retry={() => void preflight.refetch()}
      retrying={preflight.fetchStatus !== "idle"}
      paused={preflight.fetchStatus === "paused"}
      focusTarget="preflight-heading"
    />
  );
}

function Preflight({ skill, linkedVersion: version, testCase, against }: PreflightProps) {
  const navigate = useNavigate({ from: "/skills/$skillId/test-cases/$testCaseId/runs/new" });
  const me = useMe();
  const testCaseInfo = useTestCase(testCase);
  const skillInfo = useSkillDetail(skill);
  const versions = useSkillVersions(skill);
  const contextMatches =
    typeof testCaseInfo.data?.skill_id === "string" &&
    testCaseInfo.data.skill_id.toLowerCase() === skill;
  const versionKnown =
    versions.data?.versions.some((item) => item.version_id.toLowerCase() === version) ?? false;
  const contextReady =
    contextMatches &&
    versionKnown &&
    [testCaseInfo, versions].every((query) => query.isSuccess && query.fetchStatus === "idle");
  const preflight = usePreflight(skill, version, testCase, contextReady);
  const start = useConfirmAndStartRun(skill, testCase);

  if (unauthenticated(me.error)) {
    return (
      <section>
        <h1>執行前權限確認</h1>
        <LoginRequired what="試跑與執行前權限確認" />
      </section>
    );
  }

  const shellProps = {
    skill,
    version,
    skillInfo,
    testCaseInfo,
    criteria: testCaseInfo.data?.acceptance_criteria.length,
    starting: start.isPending,
    outcome: <RunStartOutcome {...{ start, skill, version, against }} />,
    onPick: (id: string) => {
      void navigate({
        search: { version: id, against },
      });
    },
  };

  if (testCaseInfo.isPending || testCaseInfo.fetchStatus !== "idle")
    return (
      <PreflightShell {...shellProps}>
        <Loading what="測試題脈絡" paused={testCaseInfo.fetchStatus === "paused"} />
      </PreflightShell>
    );
  if (testCaseInfo.error)
    return (
      <PreflightShell {...shellProps}>
        <p className="note">測試題可讀取後，才會顯示這次試跑的權限摘要。</p>
      </PreflightShell>
    );
  if (!contextMatches)
    return (
      <PreflightShell {...shellProps} showVersionPicker={false}>
        <ContextMismatch testCaseId={testCase} skillId={testCaseInfo.data.skill_id} />
      </PreflightShell>
    );
  if (version === "")
    return (
      <PreflightShell {...shellProps}>
        <p>請先選擇小工具 Version，再核對權限摘要。</p>
      </PreflightShell>
    );
  if (versions.isPending || versions.fetchStatus !== "idle")
    return (
      <PreflightShell {...shellProps}>
        <VersionCheckNote paused={versions.fetchStatus === "paused"} />
      </PreflightShell>
    );
  if (versions.error)
    return (
      <PreflightShell {...shellProps}>
        <p className="note">Version 清單可讀取後，才會顯示權限摘要。</p>
      </PreflightShell>
    );
  if (!versionKnown)
    return (
      <PreflightShell {...shellProps}>
        <p className="notice notice-danger" role="alert">
          這個 Version 不屬於這個小工具。請從上面的清單改選；平台沒有讀取權限摘要，也不會開始試跑。
        </p>
      </PreflightShell>
    );
  return (
    <PreflightShell {...shellProps}>
      <PermissionSummary {...{ preflight, start, version }} />
    </PreflightShell>
  );
}

function PermissionSummary({
  preflight,
  start,
  version,
}: {
  preflight: ReturnType<typeof usePreflight>;
  start: ReturnType<typeof useConfirmAndStartRun>;
  version: string;
}) {
  if (preflight.isPending)
    return <Loading what="權限摘要" paused={preflight.fetchStatus === "paused"} />;
  if (preflight.error) return <PreflightReadFailure preflight={preflight} />;
  if (preflight.fetchStatus !== "idle")
    return <Loading what="權限摘要" paused={preflight.fetchStatus === "paused"} />;

  const facts = preflight.data;
  const ceiling = runCeilingCredits(facts.ceiling_credits);

  return (
    <>
      <p>以下是這次試跑可以接觸的範圍。確認後才會開始執行。</p>

      <PreflightFacts
        summary={facts.summary}
        cost={facts.estimated_cost}
        ceiling={ceiling}
        quota={facts.quota}
      />

      {facts.notes.map((n) => (
        <p key={n} className="notice">
          {n}
        </p>
      ))}

      <RunStartControl
        start={start}
        version={version}
        hash={facts.summary_hash}
        blocked={facts.blocked}
        ceiling={ceiling}
      />
    </>
  );
}

function VersionCheckNote({ paused }: { paused: boolean }) {
  return (
    <p className="note">
      {paused
        ? "等待連線以確認這個版本；恢復連線後會繼續讀取。"
        : "正在確認這個 Version 是否屬於目前的小工具。"}
    </p>
  );
}

function ContextMismatch({ testCaseId, skillId }: { testCaseId: string; skillId: string }) {
  return (
    <section className="notice notice-danger" role="alert">
      <h2>小工具與測試題不相符</h2>
      <p>平台沒有讀取權限摘要，也不會開始試跑。</p>
      <p>
        <Link
          to="/skills/$skillId/test-cases/$testCaseId/runs/new"
          params={{ skillId, testCaseId }}
          search={{ version: undefined }}
        >
          回到這個測試題所屬的小工具，再選擇 Version
        </Link>
      </p>
    </section>
  );
}

import { useUninvited } from "../../../core/session/me.service";
import { Loading } from "../../../shared/ui/Loading";
import { PageReadFailure } from "../../../shared/ui/LoginRequired";
import { useRef, useState } from "react";
import { Link, useParams, useSearch } from "@tanstack/react-router";
import {
  useCreateDownload,
  usePackagingPreview,
  usePackagingTargets,
  useInvalidateDownloads,
  type PackagingPreview,
  type PackagingTargetId,
} from "../packaging.service";
import {
  SkillWorkspaceNav,
  unreadableSkillSentence,
  useEmbeddedSkillDetail,
  useSkillVersions,
} from "../../skill";
import { packagingGate } from "../packaging.model";
import { matchingBuiltArtifact, resolveTarget, samePackageSettings } from "./build.model";
import { LabelledBadge } from "../../../shared/ui/LabelledBadge";
import { LicenseBadge, LicenseNotes } from "../../../shared/ui/LicenseBadge";
import { RiskIndicator } from "../../../shared/ui/RiskIndicator";
import { RiskVerdict } from "./components/RiskVerdict";
import { BlockedNotice } from "./components/BlockedNotice";
import { VersionPickerSection } from "./components/VersionPickerSection";
import { CompatibilitySection } from "./components/CompatibilitySection";
import { PackagingTargetsSection } from "./components/PackagingTargetsSection";
import { IncludeTestCasesSection } from "./components/IncludeTestCasesSection";
import { PackagingPreviewSection } from "./components/PackagingPreviewSection";
import { BuildControl } from "./components/BuildControl";
import { BuiltResultNotice } from "./components/BuiltResultNotice";
import { useContinuationFocus } from "../../../shared/ui/useContinuationFocus";

type PackagingSearch = { version?: string };

function PackagingVersionLabel({
  skillId,
  versionId,
  latestVersionId,
  latestVersionNumber,
  latestConfirmed,
}: {
  skillId: string;
  versionId: string;
  latestVersionId?: string;
  latestVersionNumber?: number;
  latestConfirmed: boolean;
}) {
  const versions = useSkillVersions(skillId);
  const selected = versions.error
    ? undefined
    : versions.data?.versions.find(
        (item) => item.version_id.toLowerCase() === versionId.toLowerCase(),
      );
  const isLatest = versionId.toLowerCase() === latestVersionId?.toLowerCase();
  const versionNumber = selected?.version_number ?? (isLatest ? latestVersionNumber : undefined);

  return (
    <strong>
      正在打包 {versionNumber === undefined ? "所選版本" : `v${versionNumber}`}
      {latestConfirmed && versions.fetchStatus === "idle" && !versions.error && isLatest
        ? "（最新版本）"
        : ""}
    </strong>
  );
}

function buildButtonReason({
  pending,
  uninvited,
  target,
  targets,
  chosen,
  preview,
}: {
  pending: boolean;
  uninvited: boolean;
  target: string;
  targets: ReturnType<typeof usePackagingTargets>;
  chosen: string;
  preview: {
    isPending: boolean;
    isFetching: boolean;
    fetchStatus: string;
    error: unknown;
    data: PackagingPreview | undefined;
  };
}): string {
  if (pending) return "";
  if (uninvited) return "平台目前只讓有封測邀請的帳號建立下載套件。";
  if (targets.error) return "打包目標目前無法確認，請先恢復目標清單的讀取。";
  if (targets.fetchStatus === "paused") return "等待連線以重新確認打包目標，暫時不能建立套件。";
  if (targets.fetchStatus !== "idle" && !targets.isPending)
    return "正在重新確認打包目標，請等讀取完成後再建立套件。";
  if (isSelectedTargetMissing(chosen, target, targets))
    return "選擇的打包目標已不在可用清單，請重新選擇。";
  if (target === "") {
    return targets.isPending
      ? "還在讀打包目標清單。讀到之前沒有目標可以送出，所以按鈕還不能按。"
      : "目前沒有可用的打包目標，無法送出設定。";
  }
  if (preview.fetchStatus === "paused") return "等待連線以重新確認打包預覽，暫時不能建立套件。";
  if (preview.isPending) return "打包預覽還在計算，算完才知道這些設定能不能打包。";
  if (preview.isFetching) return "正在重新確認打包預覽，請等讀取完成後再建立套件。";
  if (preview.error) {
    return "打包預覽讀不到，因此無法確認這些設定能不能打包。沒有確認過就不會打包。";
  }
  if (!preview.data) return "還沒有打包預覽可以依據，所以按鈕還不能按。";
  return "";
}

function isSelectedTargetMissing(
  chosen: string,
  target: string,
  targets: ReturnType<typeof usePackagingTargets>,
) {
  return Boolean(chosen && targets.data && !targets.error && target === "");
}

function readableTarget(
  chosen: PackagingTargetId | "",
  targets: ReturnType<typeof usePackagingTargets>,
) {
  return targets.error || targets.fetchStatus !== "idle"
    ? ""
    : resolveTarget(chosen, targets.data?.targets);
}

function PackagingSkillReadFailure({
  skill,
  unreadable,
}: {
  skill: ReturnType<typeof useEmbeddedSkillDetail>;
  unreadable: string | undefined;
}) {
  return (
    <PageReadFailure
      heading="小工具套件"
      error={skill.error}
      what="這個小工具"
      paused={skill.fetchStatus === "paused"}
      retry={unreadable ? undefined : () => void skill.refetch()}
      retrying={!unreadable && skill.isFetching}
    >
      {unreadable && <p role="alert">{unreadable}</p>}
    </PageReadFailure>
  );
}

export function Packaging() {
  const { skillId } = useParams({ from: "/skills/$skillId/package" });
  return <PackagingWorkspace key={skillId} skillId={skillId} />;
}

function PackagingWorkspace({ skillId }: { skillId: string }) {
  const { version } = useSearch({ strict: false }) as PackagingSearch;
  const skill = useEmbeddedSkillDetail(skillId);
  const targets = usePackagingTargets();
  const invalidateDownloads = useInvalidateDownloads();

  const [chosen, setChosen] = useState<PackagingTargetId | "">("");
  const [includeTestCases, setIncludeTestCases] = useState(false);

  const versionId = version || skill.data?.version?.version_id || "";
  const target = readableTarget(chosen, targets);
  const selectedTarget = resolveTarget(chosen, targets.data?.targets);
  const preview = usePackagingPreview(skillId, versionId, target, includeTestCases);

  const build = useCreateDownload(skillId);
  const uninvited = useUninvited();
  const built = matchingBuiltArtifact(build, skillId);
  const currentSubmission = samePackageSettings(build.variables, {
    versionId,
    target: selectedTarget as PackagingTargetId,
    includeTestCases,
  });
  const resultTarget = useRef<HTMLElement>(null);
  useContinuationFocus(
    String(build.submittedAt),
    !build.isPending && !preview.isFetching && currentSubmission && Boolean(built || build.error),
    resultTarget,
  );
  const bindResultTarget = (element: HTMLElement | null) => {
    resultTarget.current = element;
  };
  const buildPackage = () =>
    build.mutate(
      { versionId, target: target as PackagingTargetId, includeTestCases },
      { onError: () => void preview.refetch() },
    );

  if (skill.isPending) return <Loading what="這個小工具" paused={skill.fetchStatus === "paused"} />;
  if (skill.error)
    return (
      <PackagingSkillReadFailure skill={skill} unreadable={unreadableSkillSentence(skill.error)} />
    );
  if (!skill.data) return <p role="alert">找不到這個小工具。</p>;

  const gate = packagingGate(skill.data);
  const deadReason = buildButtonReason({
    pending: build.isPending,
    uninvited,
    target,
    targets,
    chosen,
    preview,
  });

  return (
    <section>
      <h1>小工具套件</h1>
      <SkillWorkspaceNav skillId={skillId} versionId={versionId || undefined} />
      <p>
        <Link to="/skills/$skillId" params={{ skillId }}>
          {skill.data.name}
        </Link>
        {versionId && (
          <>
            {" · "}
            <PackagingVersionLabel
              skillId={skillId}
              versionId={versionId}
              latestVersionId={skill.data.version?.version_id}
              latestVersionNumber={skill.data.version?.version_number}
              latestConfirmed={skill.fetchStatus === "idle"}
            />
          </>
        )}
      </p>
      <p className="badge-row">
        <LabelledBadge kind="redistribution" value={skill.data.redistribution} />
        <LicenseBadge license={skill.data.license} />
      </p>
      <RiskVerdict risk={skill.data.risk} />
      <details>
        <summary>風險與 License 的逐項細節（與詳情頁同一次掃描結果）</summary>
        <LicenseNotes license={skill.data.license} />
        <RiskIndicator risk={skill.data.risk} cleanVerdict={false} />
      </details>
      {versionId === "" ? (
        <p role="alert">
          無權檢視——這個工作區看不到這個小工具的版本內容。別人的小工具要複製一份
          之後才會有屬於你的版本；這不代表它沒有版本。沒有版本內容就沒有東西可以打包。
        </p>
      ) : (
        <>
          <VersionPickerSection skillId={skillId} versionId={versionId} />

          {gate && <BlockedNotice reason={gate} />}

          <CompatibilitySection compatibility={skill.data.compatibility} />

          <PackagingTargetsSection
            targets={targets}
            selected={selectedTarget}
            onSelect={setChosen}
          />

          <IncludeTestCasesSection checked={includeTestCases} onChange={setIncludeTestCases} />

          <PackagingPreviewSection preview={preview} target={target} />

          <BuildControl
            skillId={skillId}
            build={build}
            preview={preview}
            deadReason={deadReason}
            onBuild={buildPackage}
            onResultTarget={bindResultTarget}
          />

          {built && (
            <BuiltResultNotice
              built={built}
              skillId={skillId}
              versionId={built.skill_version_id}
              onDownload={invalidateDownloads}
              current={currentSubmission}
              onResultTarget={bindResultTarget}
            />
          )}
        </>
      )}
    </section>
  );
}

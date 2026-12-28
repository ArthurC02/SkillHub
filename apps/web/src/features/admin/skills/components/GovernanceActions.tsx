import { useState } from "react";
import {
  useGovernanceAction,
  useVersionSuspension,
  type SkillGovernance,
} from "../../admin.service";
import { formatAt } from "../../../../shared/ui/Timestamp.model";
import { ConfirmDelete } from "../../../../shared/ui/ConfirmDelete";
import { WriteFailure } from "../../components/WriteFailure";
import { ActionForm } from "../../components/ActionForm";
import { REDISTRIBUTION_LABEL } from "../../admin.model";

const TAKEDOWN_SCOPE =
  "下架後這個小工具從目錄與搜尋消失，不能再下載或試跑；既有的試跑紀錄仍可追溯。審查結束後可以在這裡恢復上架，下架前請先確認。";

export function GovernanceActions({
  skill,
  onTakedown,
  onOutcome,
  onDraftChange,
}: {
  skill: SkillGovernance;
  onTakedown: () => void;
  onOutcome: (message: string) => void;
  onDraftChange: () => void;
}) {
  return (
    <>
      <h2>對「{skill.name}」的動作</h2>
      <RestrictionAction skill={skill} onOutcome={onOutcome} onDraftChange={onDraftChange} />

      <VersionSuspensionAction skill={skill} onOutcome={onOutcome} onDraftChange={onDraftChange} />

      <RedistributionAction skill={skill} onOutcome={onOutcome} onDraftChange={onDraftChange} />

      <TakedownAction
        skillId={skill.skill_id}
        onTakedown={onTakedown}
        onDraftChange={onDraftChange}
      />
    </>
  );
}

function RedistributionAction({
  skill,
  onOutcome,
  onDraftChange,
}: {
  skill: SkillGovernance;
  onOutcome: (message: string) => void;
  onDraftChange: () => void;
}) {
  const redistribution = useGovernanceAction(skill.skill_id, "redistribution", ({ body }) =>
    onOutcome(
      `「${skill.name}」的再散布判定已改為「${REDISTRIBUTION_LABEL[String(body.value)] ?? String(body.value)}」。`,
    ),
  );
  const [verdict, setVerdict] = useState("");
  const [licenseExpression, setLicenseExpression] = useState("");
  const [licenseSource, setLicenseSource] = useState("");
  const releasing = verdict === "allowed";

  return (
    <>
      <h3>再散布判定</h3>
      {skill.redistribution === "generated" ? (
        <p className="note">
          這是平台生成的小工具，「生成」是它來源的唯一紀錄，平台不接受改寫成其他判定。要讓它不能被讀取、試跑或打包，請改用上面的受限展示。
        </p>
      ) : (
        <details id="admin-skill-redistribution" onInput={onDraftChange}>
          <summary>填寫判定與理由</summary>
          <ActionForm
            id="admin-redistribution"
            submitLabel="送出判定"
            pending={redistribution.isPending}
            error={redistribution.error}
            ready={
              verdict !== "" &&
              (!releasing || (licenseExpression.trim() !== "" && licenseSource !== ""))
            }
            contextKey={`${skill.skill_id}:${verdict}:${licenseExpression.trim()}:${licenseSource}`}
            onSubmit={(note) => {
              onDraftChange();
              redistribution.mutate({
                method: "PUT",
                body: releasing
                  ? {
                      value: verdict,
                      note,
                      license_expression: licenseExpression.trim(),
                      license_source: licenseSource,
                    }
                  : { value: verdict, note },
              });
            }}
          >
            <div className="field">
              <label htmlFor="admin-redistribution-value">判定</label>
              <select
                id="admin-redistribution-value"
                value={verdict}
                required
                onChange={(event) => {
                  onDraftChange();
                  setVerdict(event.target.value);
                  redistribution.reset();
                }}
                disabled={redistribution.isPending}
              >
                <option value="" disabled>
                  選擇判定
                </option>
                <option value="blocked">{REDISTRIBUTION_LABEL.blocked}</option>
                <option value="unknown">{REDISTRIBUTION_LABEL.unknown}</option>
                <option value="allowed">{REDISTRIBUTION_LABEL.allowed}（要附授權證據）</option>
              </select>
            </div>
            {releasing && (
              <>
                <div className="field">
                  <label htmlFor="admin-license-expression">授權條款（例如 MIT）</label>
                  <input
                    id="admin-license-expression"
                    value={licenseExpression}
                    onChange={(event) => {
                      onDraftChange();
                      setLicenseExpression(event.target.value);
                      redistribution.reset();
                    }}
                    readOnly={redistribution.isPending}
                  />
                </div>
                <div className="field">
                  <label htmlFor="admin-license-source">證據來源</label>
                  <select
                    id="admin-license-source"
                    value={licenseSource}
                    onChange={(event) => {
                      onDraftChange();
                      setLicenseSource(event.target.value);
                      redistribution.reset();
                    }}
                    disabled={redistribution.isPending}
                  >
                    <option value="">選一個</option>
                    <option value="manifest">SKILL.md 的宣告</option>
                    <option value="manifest-referenced-file">SKILL.md 指向的授權檔</option>
                    <option value="package-license-file">套件裡的授權檔</option>
                    <option value="repo-license-file">儲存庫根目錄的授權檔</option>
                  </select>
                </div>
              </>
            )}
          </ActionForm>
        </details>
      )}
    </>
  );
}

function RestrictionAction({
  skill,
  onOutcome,
  onDraftChange,
}: {
  skill: SkillGovernance;
  onOutcome: (message: string) => void;
  onDraftChange: () => void;
}) {
  const restriction = useGovernanceAction(skill.skill_id, "restriction", ({ method }) =>
    onOutcome(
      method === "DELETE"
        ? `「${skill.name}」已解除受限展示。`
        : `「${skill.name}」已設定受限展示。`,
    ),
  );

  return (
    <>
      <h3>{skill.access_restriction ? "解除受限展示" : "設定受限展示"}</h3>
      <p className="note">受限展示關掉全文與試跑，小工具仍在搜尋裡。可以用同一個地方改回來。</p>
      <details id="admin-skill-restriction" onInput={onDraftChange}>
        <summary>填寫變更理由</summary>
        <ActionForm
          key={skill.access_restriction ?? "unrestricted"}
          id="admin-restriction"
          submitLabel={skill.access_restriction ? "解除受限" : "設定受限"}
          pending={restriction.isPending}
          error={restriction.error}
          onSubmit={(note) => {
            onDraftChange();
            if (skill.access_restriction) restriction.mutate({ method: "DELETE", body: { note } });
            else restriction.mutate({ method: "PUT", body: { reason: "license-review", note } });
          }}
        />
      </details>
    </>
  );
}

function VersionSuspensionAction({
  skill,
  onOutcome,
  onDraftChange,
}: {
  skill: SkillGovernance;
  onOutcome: (message: string) => void;
  onDraftChange: () => void;
}) {
  const [versionId, setVersionId] = useState("");
  const chosen = skill.versions.find((version) => version.version_id === versionId);
  const suspension = useVersionSuspension(versionId, ({ method }) =>
    onOutcome(
      `「${skill.name}」第 ${chosen?.version_number} 版${method === "DELETE" ? "已解除停用" : "已停用"}。`,
    ),
  );
  const stopped = skill.versions.filter((version) => version.suspended);

  return (
    <>
      <h3>停用單一版本</h3>
      <p className="note">
        停用後，新的試跑不能再用這一版，內容完全相同的複本也一併停止；還在排隊等待的試跑會被拒絕。過去的試跑紀錄、下載與目錄不受影響。可以在同一個地方解除停用。
      </p>
      <p>
        {stopped.length === 0
          ? "沒有停用中的版本。"
          : `停用中：${stopped.map((version) => `第 ${version.version_number} 版`).join("、")}。`}
      </p>
      <details id="admin-skill-suspension" onInput={onDraftChange}>
        <summary>選擇版本並填寫理由</summary>
        <div className="field">
          <label htmlFor="admin-suspension-version">版本</label>
          <select
            id="admin-suspension-version"
            value={versionId}
            onChange={(event) => {
              onDraftChange();
              setVersionId(event.target.value);
              suspension.reset();
            }}
            disabled={suspension.isPending}
          >
            <option value="" disabled>
              選擇版本
            </option>
            {skill.versions.map((version) => (
              <option key={version.version_id} value={version.version_id}>
                第 {version.version_number} 版（{formatAt(version.created_at, "day")}）
                {version.suspended && "已停用"}
              </option>
            ))}
          </select>
        </div>
        <ActionForm
          id="admin-suspension"
          submitLabel={chosen?.suspended ? "解除停用" : "停用這一版"}
          pending={suspension.isPending}
          error={suspension.error}
          ready={chosen !== undefined}
          onSubmit={(note) => {
            onDraftChange();
            suspension.mutate({ method: chosen?.suspended ? "DELETE" : "PUT", body: { note } });
          }}
        />
      </details>
    </>
  );
}

function TakedownAction({
  skillId,
  onTakedown,
  onDraftChange,
}: {
  skillId: string;
  onTakedown: () => void;
  onDraftChange: () => void;
}) {
  const takedown = useGovernanceAction(skillId, "takedown", onTakedown);
  const [takedownReason, setTakedownReason] = useState("");

  return (
    <>
      <h3>下架</h3>
      <p id="admin-takedown-consequences" className="note">
        {TAKEDOWN_SCOPE}
      </p>
      <details id="admin-skill-takedown">
        <summary aria-describedby="admin-takedown-consequences">填寫下架理由</summary>
        <div className="field">
          <label htmlFor="admin-takedown-reason">下架理由（必填，會寫進動作紀錄）</label>
          <input
            id="admin-takedown-reason"
            value={takedownReason}
            onChange={(event) => {
              setTakedownReason(event.target.value);
              onDraftChange();
              takedown.reset();
            }}
            readOnly={takedown.isPending}
          />
        </div>
        {takedownReason.trim() === "" ? (
          <p className="note">填了理由才能下架。</p>
        ) : (
          <ConfirmDelete
            key={takedownReason.trim()}
            scopeId="admin-takedown-scope"
            scope={TAKEDOWN_SCOPE}
            pending={takedown.isPending}
            label="下架"
            confirmLabel="確認下架"
            onConfirm={() =>
              takedown.mutate({ method: "PUT", body: { reason: takedownReason.trim() } })
            }
          />
        )}
        <WriteFailure error={takedown.error} />
      </details>
    </>
  );
}

export function LiftTakedownAction({
  skill,
  onOutcome,
}: {
  skill: SkillGovernance;
  onOutcome: (message: string) => void;
}) {
  const lift = useGovernanceAction(skill.skill_id, "takedown", () =>
    onOutcome(`「${skill.name}」已恢復上架。`),
  );

  return (
    <>
      <h2>對「{skill.name}」的動作</h2>
      <h3>恢復上架</h3>
      <p className="note">恢復後它回到目錄與搜尋，可以再下載或試跑。審查結束才恢復。</p>
      <details id="admin-skill-lift-takedown">
        <summary>填寫恢復理由</summary>
        <ActionForm
          id="admin-lift-takedown"
          submitLabel="恢復上架"
          pending={lift.isPending}
          error={lift.error}
          onSubmit={(note) => lift.mutate({ method: "DELETE", body: { note } })}
        />
      </details>
    </>
  );
}

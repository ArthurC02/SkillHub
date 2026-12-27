import { useSkillVersions } from "../skills.service";
import { Loading } from "../../../shared/ui/Loading";
import { ReadFailure } from "../../../shared/ui/LoginRequired";
import { formatAt } from "../../../shared/ui/Timestamp.model";

export function SkillVersionPicker({
  skillId,
  value,
  onPick,
  disabledReason,
}: {
  skillId: string;
  value: string;
  onPick: (versionId: string) => void;
  disabledReason?: string;
}) {
  const versions = useSkillVersions(skillId);
  const list = versions.error ? [] : (versions.data?.versions ?? []);
  const unreadable = versions.isPending || Boolean(versions.error);
  const paused = versions.fetchStatus === "paused";
  const selected = list.find((version) => version.version_id.toLowerCase() === value.toLowerCase());
  const unknown = value !== "" && !selected;
  const id = `skill-version-${skillId}`;
  const groupId = `${id}-group`;
  const statusId = `${id}-read-status`;

  return (
    // div, not p: Loading/ReadFailure below can render block elements, which <p> can't contain.
    <div id={groupId} tabIndex={-1} role="group" aria-label="小工具版本選擇">
      <label htmlFor={id}>小工具 Version</label>{" "}
      <select
        id={id}
        value={selected?.version_id ?? value}
        onChange={(e) => onPick(e.target.value)}
        disabled={unreadable || Boolean(disabledReason)}
        aria-describedby={unreadable || paused || disabledReason ? statusId : undefined}
      >
        {value === "" && <option value="">請選擇版本…</option>}
        {unknown && (
          <option value={value}>
            {value}（{unreadable ? "清單尚未確認" : "不在下面的清單裡"}）
          </option>
        )}
        {list.map((v, i) => (
          <option key={v.version_id} value={v.version_id}>
            v{v.version_number}
            {i === 0 ? (versions.fetchStatus === "idle" ? "（最新）" : "（上次讀取時最新）") : ""}・
            {formatAt(v.created_at)}
          </option>
        ))}
      </select>{" "}
      <VersionReadState
        versions={versions}
        statusId={statusId}
        focusTarget={groupId}
        disabledReason={disabledReason}
      />
    </div>
  );
}

function VersionReadState({
  versions,
  statusId,
  focusTarget,
  disabledReason,
}: {
  versions: ReturnType<typeof useSkillVersions>;
  statusId: string;
  focusTarget: string;
  disabledReason: string | undefined;
}) {
  const paused = versions.fetchStatus === "paused";
  return (
    <>
      <div id={statusId}>
        {disabledReason && <p className="note">{disabledReason}</p>}
        {versions.isPending && (
          <Loading what="版本清單" className="note" paused={versions.fetchStatus === "paused"} />
        )}
        <ReadFailure
          error={versions.error}
          what="版本清單"
          paused={paused}
          retry={() => void versions.refetch()}
          retrying={versions.isFetching}
          focusTarget={focusTarget}
        />
        {!versions.isPending && !versions.error && paused && (
          <p className="note" role="status">
            等待連線以確認版本清單；目前無法確認最新版本。
          </p>
        )}
      </div>
      {!versions.isPending &&
        !versions.error &&
        versions.fetchStatus === "idle" &&
        versions.data?.versions.length === 0 && (
          <span className="note">
            這個工作區沒有這個小工具的任何版本可選——不代表這個小工具沒有版本，複製一份
            之後才會有屬於你的版本。
          </span>
        )}
    </>
  );
}

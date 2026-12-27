import { Link } from "@tanstack/react-router";
import { downloadHref, type CreatedDownloadArtifact } from "../../packaging.service";
import { DownloadArtifactFacts } from "../../components/DownloadArtifactFacts";
import { PackageGuidance, PackageIntegrityNotice } from "../../components/PackageGuidance";

export function BuiltResultNotice({
  built,
  skillId,
  versionId,
  onDownload,
  current,
  onResultTarget,
}: {
  built: CreatedDownloadArtifact;
  skillId: string;
  versionId: string;
  onDownload: () => void;
  current: boolean;
  onResultTarget: (element: HTMLElement | null) => void;
}) {
  return (
    <div>
      <h2>這次提交的打包結果</h2>
      <p role="status">
        {built.duplicate
          ? "已有相同套件：同一個版本、同一個目標、同一個測試題選項先前就打過，這就是那一份，不是第二份。"
          : "套件已建立。"}
      </p>
      {!current && (
        <p className="notice">
          這是上次提交的結果；目前選擇的版本、目標或測試題選項已有變更，尚未用目前設定建立套件。
        </p>
      )}
      <DownloadArtifactFacts artifact={built} />
      <PackageGuidance kinds={[built.plugin ? "plugin" : "skill"]} />
      <PackageIntegrityNotice />
      <p>
        {built.servable ? (
          <a
            ref={onResultTarget}
            tabIndex={0}
            href={downloadHref(built.artifact_id)}
            onClick={onDownload}
          >
            下載 {built.file_name}
          </a>
        ) : (
          <>
            <span>{built.serve_state.label}；目前不能下載。</span>{" "}
            <Link
              ref={onResultTarget}
              tabIndex={0}
              to="/workspace/downloads"
              search={{ artifact: built.artifact_id }}
            >
              在交付紀錄查看這一份
            </Link>
          </>
        )}
      </p>
      <p>
        <Link
          tabIndex={0}
          to="/skills/$skillId/versions/$versionId"
          params={{ skillId, versionId }}
        >
          回到這一版，繼續發佈
        </Link>
        {built.servable && (
          <>
            {" ｜ "}
            <Link tabIndex={0} to="/workspace/downloads" search={{ artifact: built.artifact_id }}>
              在交付紀錄查看這一份
            </Link>
          </>
        )}
      </p>
    </div>
  );
}

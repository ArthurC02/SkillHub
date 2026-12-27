import { Link } from "@tanstack/react-router";
import type { DownloadArtifact } from "../packaging.service";
import { bytes } from "../../../shared/format";
import { Timestamp } from "../../../shared/ui/Timestamp";

function artifactLabel(artifact: DownloadArtifact) {
  if (artifact.plugin) return "組合小工具（Plugin）";
  if (artifact.target === "standard") return "標準套件";
  if (artifact.target === "claude-code" || artifact.target === "claude-agent-sdk")
    return `安裝設定（${artifact.target}）`;
  return artifact.target;
}

export function DownloadArtifactFacts({ artifact }: { artifact: DownloadArtifact }) {
  const expired = artifact.serve_state.value === "expired";
  const lost = artifact.serve_state.value === "lost";
  const purged = artifact.serve_state.value === "purged";

  return (
    <>
      <p>
        <strong>{artifact.file_name}</strong>{" "}
        <span className="badge">{artifactLabel(artifact)}</span>{" "}
        <span className="badge">{artifact.includes_test_cases ? "含測試題" : "不含測試題"}</span>{" "}
        {(expired || lost || purged) && (
          <span className="badge badge-expired">
            {lost ? "檔案遺失" : purged ? "檔案不存在" : "已過期"}
          </span>
        )}
      </p>
      <p className="note">
        版本：{artifact.version_state.label}
        {artifact.version_state.note && <> — {artifact.version_state.note}</>}
      </p>
      <p className="note">
        {bytes(artifact.size_bytes)}｜狀態：{artifact.serve_state.label}｜建立於{" "}
        <Timestamp at={artifact.created_at} />
        ｜已下載 {artifact.download_count} 次
      </p>
      <p className="note">
        {expired ? (
          <>
            已於 <Timestamp at={artifact.expires_at} /> 到期，不再提供下載，這筆紀錄保留。
          </>
        ) : artifact.serve_state.note ? (
          artifact.serve_state.note
        ) : (
          <>
            到期時間：
            <Timestamp at={artifact.expires_at} />
          </>
        )}
      </p>
      <details>
        <summary>雜湊與打包器版本</summary>
        <ul className="note">
          <li>打包目標識別碼：{artifact.target}</li>
          <li>
            內容雜湊（SHA-256，對整包 zip 的位元組算的；下載回去對檔案算一次 SHA-256
            應該得到同一串）：<code>{artifact.content_hash}</code>
          </li>
          <li>
            Manifest 雜湊（SHA-256，對套件清單算的，不含 zip 本身的 metadata、也不含 manifest
            自己；用來判斷內容和上次一不一樣）：<code>{artifact.manifest_hash}</code>
          </li>
          <li>打包器版本：{artifact.packager_version ?? "未測量"}</li>
          <li>Profile 版本：{artifact.profile_version ?? "無（標準套件沒有 Profile）"}</li>
          {artifact.plugin ? (
            <li>
              Plugin：{artifact.plugin.name} v{artifact.plugin.version}
              <ul>
                {artifact.plugin.members.map((member) => (
                  <li key={member.skill_version_id}>
                    <Link
                      to="/skills/$skillId/versions/$versionId"
                      params={{
                        skillId: member.skill_id,
                        versionId: member.skill_version_id,
                      }}
                    >
                      {member.name}
                    </Link>
                    （v{member.version_number}）
                  </li>
                ))}
              </ul>
            </li>
          ) : (
            <li>
              小工具 Version ID：
              {artifact.skill_version_id ? <code>{artifact.skill_version_id}</code> : "未提供"}
              {artifact.version_number !== undefined && `（v${artifact.version_number}）`}
            </li>
          )}
        </ul>
      </details>
    </>
  );
}

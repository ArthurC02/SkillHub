import { Loading } from "../../../../shared/ui/Loading";
import { ReadFailure } from "../../../../shared/ui/LoginRequired";
import { useRef, useState } from "react";
import { isWriteResultUnknown } from "../../../../core/api/client";
import { useDeleteRunArtifact, useRunArtifacts } from "../../runs.service";
import { ConfirmDelete } from "../../../../shared/ui/ConfirmDelete";
import { RunArtifactFacts } from "./RunArtifactFacts";
import { useContinuationFocus } from "../../../../shared/ui/useContinuationFocus";

export function RunArtifacts({ runId }: { runId: string }) {
  const artifacts = useRunArtifacts(runId);
  const readableArtifacts = artifacts.error ? undefined : artifacts.data;
  const [message, setMessage] = useState("");
  const remove = useDeleteRunArtifact(runId);
  const result = useRef<HTMLDivElement>(null);
  useContinuationFocus(
    remove.submittedAt ? String(remove.submittedAt) : undefined,
    !remove.isPending && Boolean(message || remove.error),
    result,
  );

  return (
    <>
      <h2 id="run-artifacts-heading" tabIndex={-1}>
        這次試跑的產出
      </h2>
      {artifacts.isPending && (
        <Loading what="產出清單" paused={artifacts.fetchStatus === "paused"} />
      )}
      <ReadFailure
        error={artifacts.error}
        what="產出清單"
        retry={() => void artifacts.refetch()}
        retrying={artifacts.isFetching}
        paused={artifacts.fetchStatus === "paused"}
        focusTarget="run-artifacts-heading"
      />
      <div
        id="run-artifacts-result"
        ref={result}
        tabIndex={-1}
        role="group"
        aria-label="刪除產出結果"
      >
        <ReadFailure error={remove.error} what="刪除這個產出">
          <p role="alert">
            {isWriteResultUnknown(remove.error)
              ? "沒有收到可確認的刪除回應。請核對下方重讀的產出清單；仍列出時可再次刪除，重複刪除不算失敗。"
              : "沒有刪成，可以再按一次。"}
          </p>
        </ReadFailure>
        {message && <p role="status">{message}</p>}
      </div>
      {readableArtifacts && artifacts.fetchStatus === "paused" && (
        <p className="note" role="status">
          等待連線以更新產出清單；目前顯示上次取得的內容。
        </p>
      )}
      {readableArtifacts?.truncated && (
        <p className="notice" role="status">
          有些產出未被收集；清單只保留成功收集的檔案。
        </p>
      )}

      {readableArtifacts &&
        (readableArtifacts.artifacts.length === 0 ? (
          <p>
            {readableArtifacts.truncated
              ? "收集結果為空，無法據此判定這次試跑沒有產生檔案。"
              : "這次試跑沒有留下任何檔案產出。"}
          </p>
        ) : (
          <>
            <p className="note">
              這些檔案平台都不提供下載連結：每一個都是沙箱的產出，控制平面不打開它。
              {readableArtifacts.artifacts.some((a) => !a.expires_at) &&
                "「尚未定值」是平台還沒有為試跑產出定下保存期限，這不表示它會永久保留。"}
            </p>
            <ul className="download-list">
              {readableArtifacts.artifacts.map((artifact) => (
                <li key={artifact.artifact_id} className="download-item">
                  <RunArtifactFacts artifact={artifact} />
                  <p>
                    <ConfirmDelete
                      scopeId={`run-artifact-scope-${artifact.artifact_id}`}
                      pending={remove.isPending}
                      onAsk={() => {
                        setMessage("");
                        remove.reset();
                      }}
                      onConfirm={() =>
                        remove.mutate(artifact.artifact_id, {
                          onSuccess: () =>
                            setMessage(
                              `已刪除「${artifact.file_name}」在這次試跑中的產出。試跑紀錄與評估判定保留。`,
                            ),
                        })
                      }
                      scope={
                        <>
                          <strong>這次會處理：</strong>刪除產出「{artifact.file_name}
                          」，從這次試跑的產出清單移除。
                          <br />
                          <strong>能救回多久：</strong>
                          沒有回收桶或還原功能，刪除後無法取回這個產出。
                          <br />
                          <strong>不受影響：</strong>
                          試跑紀錄、評估判定與其他產出保留；已引用的評估會標示證據已不存在。
                          <br />
                          <strong>另外要刪：</strong>其他產出須分別刪除。重複刪除不算失敗。
                        </>
                      }
                    />
                  </p>
                </li>
              ))}
            </ul>
          </>
        ))}
    </>
  );
}

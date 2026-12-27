import { Loading } from "../../../shared/ui/Loading";
import { ReadFailure } from "../../../shared/ui/LoginRequired";
import { Timestamp } from "../../../shared/ui/Timestamp";
import { useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  downloadHref,
  useDeleteDownload,
  useDownloadRecords,
  useDownloads,
  useInvalidateDownloads,
  type DownloadArtifact,
} from "../packaging.service";
import { ConfirmDelete } from "../../../shared/ui/ConfirmDelete";
import { DownloadArtifactFacts } from "../components/DownloadArtifactFacts";
import { useContinuationFocus } from "../../../shared/ui/useContinuationFocus";
import { ListFreshness } from "../../../shared/ui/ListFreshness";
import { PackageGuidance, PackageIntegrityNotice } from "../components/PackageGuidance";
import { isWriteResultUnknown } from "../../../core/api/client";

export function Downloads({
  embedded = false,
  selectedArtifact,
}: {
  embedded?: boolean;
  selectedArtifact?: string;
}) {
  const downloads = useDownloads();
  const readableDownloads = downloads.error ? undefined : downloads.data;
  const busy = downloads.fetchStatus !== "idle";
  const [message, setMessage] = useState("");
  const remove = useDeleteDownload();
  const Heading = embedded ? "h2" : "h1";
  const headingId = embedded ? "delivery-history-heading" : "download-history-heading";
  const selectedId = selectedArtifact?.toLowerCase();
  const selected = readableDownloads?.downloads.find(
    (artifact) => artifact.artifact_id.toLowerCase() === selectedId,
  );
  const selectedElement = useRef<HTMLLIElement>(null);
  useContinuationFocus(selectedId, Boolean(selected), selectedElement);

  return (
    <section id={embedded ? "delivery-history" : undefined}>
      <Heading id={headingId} tabIndex={-1}>
        {embedded ? "交付紀錄" : "下載紀錄"}
      </Heading>
      <p className="note" data-role="teaching">
        紀錄由新到舊。到期紀錄仍保留。
      </p>

      <DownloadReadStatus downloads={downloads} headingId={headingId} />
      {readableDownloads &&
        selectedArtifact &&
        !selected &&
        !busy &&
        !(remove.isSuccess && remove.variables?.toLowerCase() === selectedId) && (
          <p role="status" className="note">
            這個工作區目前找不到這筆交付紀錄。它可能已刪除，或目前帳號無法檢視。{" "}
            <Link tabIndex={0} to="/workspace/downloads" search={{}}>
              顯示完整清單
            </Link>
          </p>
        )}
      <DownloadDeletionResult id={`${headingId}-delete-result`} remove={remove} message={message} />

      {readableDownloads &&
        (readableDownloads.downloads.length === 0 ? (
          !busy && (
            <p role="status">
              目前沒有可顯示的套件。要打包，先從{" "}
              <Link tabIndex={0} to="/library">
                資產庫
              </Link>{" "}
              選擇版本。
            </p>
          )
        ) : (
          <>
            <ul className="download-list" data-role="evidence">
              {readableDownloads.downloads.map((artifact) => {
                const current = artifact === selected;
                return (
                  <li
                    id={`download-${artifact.artifact_id.toLowerCase()}`}
                    key={artifact.artifact_id}
                    className="download-item"
                    ref={current ? selectedElement : undefined}
                    tabIndex={current ? -1 : undefined}
                    aria-current={current ? "location" : undefined}
                  >
                    {current && (
                      <p>
                        <span className="badge">續接位置</span>
                      </p>
                    )}
                    <DownloadArtifactFacts artifact={artifact} />
                    <DownloadHistory artifact={artifact} />
                    <DownloadActions
                      artifact={artifact}
                      pending={remove.isPending}
                      onAskDelete={() => {
                        setMessage("");
                        remove.reset();
                      }}
                      onConfirmDelete={() =>
                        remove.mutate(artifact.artifact_id, {
                          onSuccess: () =>
                            setMessage(
                              `已刪除「${artifact.file_name}」的下載檔案。這筆交付不再列出，已記錄的下載紀錄保留。`,
                            ),
                        })
                      }
                    />
                  </li>
                );
              })}
            </ul>
            <PackageGuidance
              kinds={readableDownloads.downloads.map((artifact) =>
                artifact.plugin ? "plugin" : "skill",
              )}
            />
            <PackageIntegrityNotice />
            <p className="note" data-role="teaching">
              到期後不再提供下載，紀錄保留。能否重新打包，仍需確認來源版本目前的可用條件。
            </p>
            <p className="note">這是你自己的下載紀錄；與平台稽核事件的保存期限、可見範圍不同。</p>
          </>
        ))}
    </section>
  );
}

function DownloadDeletionResult({
  id,
  remove,
  message,
}: {
  id: string;
  remove: ReturnType<typeof useDeleteDownload>;
  message: string;
}) {
  const result = useRef<HTMLDivElement>(null);
  useContinuationFocus(
    remove.submittedAt ? String(remove.submittedAt) : undefined,
    !remove.isPending && Boolean(message || remove.error),
    result,
  );
  return (
    <div id={id} ref={result} tabIndex={-1} role="group" aria-label="刪除套件結果">
      {message && <p role="status">{message}</p>}
      <ReadFailure error={remove.error} what="刪除這個套件">
        <p role="alert">
          {isWriteResultUnknown(remove.error)
            ? "沒有收到可確認的刪除回應。請核對重讀的交付清單；仍列出時可再次刪除，重複刪除不算失敗。"
            : "沒有刪成，可以再按一次。"}
        </p>
      </ReadFailure>
    </div>
  );
}

function DownloadReadStatus({
  downloads,
  headingId,
}: {
  downloads: ReturnType<typeof useDownloads>;
  headingId: string;
}) {
  const data = downloads.error ? undefined : downloads.data;
  const paused = downloads.fetchStatus === "paused";
  const busy = downloads.fetchStatus !== "idle";
  return (
    <>
      {(downloads.isPending || paused || (data?.downloads.length === 0 && busy)) && (
        <Loading what="下載紀錄" paused={paused} />
      )}
      <ReadFailure
        error={downloads.error}
        what="下載紀錄"
        retry={() => void downloads.refetch()}
        retrying={busy}
        focusTarget={headingId}
      />
      {data && !downloads.error && (
        <ListFreshness
          inFlight={false}
          showWhenIdle
          updatedAt={downloads.dataUpdatedAt}
          fetching={downloads.isFetching}
          paused={paused}
          subject="交付"
          refetch={async () => {
            const result = await downloads.refetch();
            if (result.error) document.getElementById(headingId)?.focus();
          }}
        />
      )}
    </>
  );
}

function DownloadHistory({ artifact }: { artifact: DownloadArtifact }) {
  const [open, setOpen] = useState(false);
  const records = useDownloadRecords(artifact.artifact_id, open && artifact.download_count > 0);
  const readableRecords = records.error ? undefined : records.data;
  const headingId = `download-records-${artifact.artifact_id}`;

  return (
    <details onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary id={headingId}>誰下載過、什麼時候（{artifact.download_count}）</summary>
      {artifact.download_count === 0 ? (
        <p className="note">
          這份清單取得時還沒有下載紀錄。建立套件不等於取走檔案；若已下載，可重新整理核對。
        </p>
      ) : (
        <>
          {records.isFetching && (
            <p role="status" className="note">
              載入下載紀錄中…（共 {artifact.download_count} 筆）
            </p>
          )}
          <ReadFailure
            error={records.error}
            what="逐筆下載紀錄"
            paused={records.fetchStatus === "paused"}
            retry={() => void records.refetch()}
            retrying={records.isFetching}
            focusTarget={headingId}
          />
          {readableRecords && (
            <ul className="note">
              {readableRecords.records.map((r) => (
                <li key={`${r.downloaded_at}-${r.actor}`}>
                  <Timestamp at={r.downloaded_at} />｜{r.actor}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </details>
  );
}

const REPACKAGEABLE = new Set(["rejected", "lost", "expired", "purged"]);

function DownloadActions({
  artifact,
  pending,
  onAskDelete,
  onConfirmDelete,
}: {
  artifact: DownloadArtifact;
  pending: boolean;
  onAskDelete: () => void;
  onConfirmDelete: () => void;
}) {
  const invalidateDownloads = useInvalidateDownloads();
  return (
    <p>
      {artifact.servable ? (
        <a tabIndex={0} href={downloadHref(artifact.artifact_id)} onClick={invalidateDownloads}>
          下載
        </a>
      ) : (
        <span className="note">{artifact.serve_state.label}</span>
      )}
      {REPACKAGEABLE.has(artifact.serve_state.value) &&
      artifact.skill_id &&
      artifact.skill_version_id ? (
        <>
          {" ｜ "}
          <Link
            tabIndex={0}
            to="/skills/$skillId/package"
            params={{ skillId: artifact.skill_id }}
            search={{ version: artifact.skill_version_id }}
          >
            重新打包這個版本
          </Link>
        </>
      ) : null}
      {artifact.skill_id && artifact.skill_version_id ? (
        <>
          {" ｜ "}
          <Link
            tabIndex={0}
            to="/skills/$skillId/versions/$versionId"
            params={{ skillId: artifact.skill_id, versionId: artifact.skill_version_id }}
          >
            來源版本
          </Link>
        </>
      ) : artifact.skill_id ? (
        <>
          {" ｜ "}
          <Link tabIndex={0} to="/skills/$skillId" params={{ skillId: artifact.skill_id }}>
            來源小工具
          </Link>
        </>
      ) : null}
      {" ｜ "}
      <ConfirmDelete
        scopeId={`delete-scope-${artifact.artifact_id}`}
        pending={pending}
        onAsk={onAskDelete}
        onConfirm={onConfirmDelete}
        scope={
          <>
            <strong>這次會處理：</strong>刪除「{artifact.file_name}
            」的下載檔案，這筆交付會從清單移除，下載連結失效。
            <br />
            <strong>能救回多久：</strong>
            沒有回收桶或還原功能。能否重新打包，仍需確認來源版本的可用狀態。
            <br />
            <strong>不受影響：</strong>
            來源版本、其他套件與已記錄的下載紀錄保留；已取走的副本不會因此刪除。
            <br />
            <strong>另外要刪：</strong>其他套件須分別刪除。重複刪除不算失敗。
          </>
        }
      />
    </p>
  );
}

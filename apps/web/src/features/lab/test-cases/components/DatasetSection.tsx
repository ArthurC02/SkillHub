import { Loading } from "../../../../shared/ui/Loading";
import { Timestamp } from "../../../../shared/ui/Timestamp";
import { ReadFailure } from "../../../../shared/ui/LoginRequired";
import { useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useDeleteDataset, useTestCaseDatasets } from "../../testcases.service";
import { ConfirmDelete } from "../../../../shared/ui/ConfirmDelete";
import { bytes } from "../../../../shared/format";
import { MutationError } from "./MutationError";
import { ListFreshness } from "../../../../shared/ui/ListFreshness";
import { useContinuationFocus } from "../../../../shared/ui/useContinuationFocus";

export function DatasetSection({
  testCaseId,
  versionId,
}: {
  testCaseId: string;
  versionId?: string;
}) {
  const datasets = useTestCaseDatasets(testCaseId);
  const reading = datasets.fetchStatus !== "idle";
  const readableDatasets = datasets.isSuccess && !reading ? datasets.data : undefined;
  const [fileName, setFileName] = useState("");
  const remove = useDeleteDataset(testCaseId);
  const refresh = async () => {
    await datasets.refetch();
    const heading = document.getElementById("test-case-datasets-heading");
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView?.({ block: "nearest", behavior: "instant" });
  };

  return (
    <>
      <h2 id="test-case-datasets-heading" tabIndex={-1}>
        測試資料
      </h2>
      <p>
        <Link
          tabIndex={0}
          to="/lab/test-cases/$testCaseId/datasets"
          params={{ testCaseId }}
          search={{ version: versionId }}
        >
          上傳檔案
        </Link>
      </p>
      {(datasets.isPending || reading) && (
        <Loading what="檔案清單" paused={datasets.fetchStatus === "paused"} />
      )}
      <ReadFailure
        error={datasets.error}
        what="檔案清單"
        retry={() => void refresh()}
        retrying={reading}
      />
      {datasets.data && !datasets.error && (
        <ListFreshness
          inFlight={false}
          showWhenIdle
          subject="檔案"
          updatedAt={datasets.dataUpdatedAt}
          fetching={datasets.isFetching}
          paused={datasets.fetchStatus === "paused"}
          refetch={refresh}
        />
      )}
      {readableDatasets &&
        (readableDatasets.datasets.length === 0 ? (
          <p>目前沒有可用的檔案。可以上傳檔案，再繼續試跑。</p>
        ) : (
          <>
            <p className="note">
              目前 {readableDatasets.datasets.length} 個檔案，合計{" "}
              {bytes(readableDatasets.total_bytes)}
              。上限在上傳頁的「大小限制」。
            </p>
            <ul className="file-tree" data-role="evidence">
              {readableDatasets.datasets.map((d) => (
                <li key={d.dataset_id}>
                  {d.file_name}{" "}
                  <span className="note">
                    （{d.content_type}・{bytes(d.size_bytes)}）
                  </span>{" "}
                  <ConfirmDelete
                    scopeId={`dataset-delete-scope-${d.dataset_id}`}
                    scope={
                      <>
                        會刪除 <strong>{d.file_name}</strong>
                        ，之後的試跑不再提供它；實際儲存清理由平台處理。
                        沒有回收桶也沒有保留期，無法復原。
                        已經跑過的試跑紀錄不受影響——它們的快照仍保留這個檔案的名稱與內容雜湊，
                        所以那些試跑紀錄仍可追溯，只是不再可重現。這個測試題本身與其他檔案都還在；
                        要連草稿一起刪，在這一頁最下面的「刪除這個測試題」。
                      </>
                    }
                    pending={remove.isPending}
                    onAsk={() => remove.reset()}
                    onConfirm={() => {
                      setFileName(d.file_name);
                      remove.mutate(d.dataset_id);
                    }}
                    label="刪除這個檔案"
                    confirmLabel="確認刪除這個檔案"
                  />
                  <p className="note">
                    保存到 <Timestamp at={d.expires_at} /> 自動刪除
                  </p>
                </li>
              ))}
            </ul>
          </>
        ))}
      <DatasetDeletionResult remove={remove} fileName={fileName} />
    </>
  );
}

function DatasetDeletionResult({
  remove,
  fileName,
}: {
  remove: ReturnType<typeof useDeleteDataset>;
  fileName: string;
}) {
  const result = useRef<HTMLDivElement>(null);
  useContinuationFocus(
    remove.submittedAt ? String(remove.submittedAt) : undefined,
    !remove.isPending && (remove.isSuccess || Boolean(remove.error)),
    result,
  );
  if (!remove.isSuccess && !remove.error) return null;
  return (
    <div ref={result} tabIndex={-1} aria-label="刪除檔案結果">
      {remove.error && <p className="note">檔案：{fileName}</p>}
      {remove.isSuccess && (
        <p role="status">
          已刪除「{fileName}
          」，之後的試跑不再提供這個檔案。快照與歷史試跑紀錄保留；其他檔案與測試題不受影響。
        </p>
      )}
      <MutationError
        error={remove.error}
        what="刪除這個檔案"
        fallback="刪除沒有成功，可以再試一次。"
        unknown={`「${fileName}」的刪除結果尚未確認。請核對重讀的檔案清單；仍列出時，再自行決定是否刪除。`}
      />
    </div>
  );
}

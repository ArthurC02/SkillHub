import type { Ref } from "react";
import { Link } from "@tanstack/react-router";
import type { useDeleteTestCase } from "../../testcases.service";
import { ConfirmDelete } from "../../../../shared/ui/ConfirmDelete";
import { MutationError } from "./MutationError";

export function DeleteTestCase({
  testCaseId,
  name,
  remove,
  onDelete,
  checking,
}: {
  testCaseId: string;
  name: string;
  remove: ReturnType<typeof useDeleteTestCase>;
  onDelete: () => void;
  checking: boolean;
}) {
  return (
    <>
      <h2>刪除這個測試題</h2>
      <p>
        <ConfirmDelete
          scopeId={`delete-scope-${testCaseId}`}
          scope={
            <>
              會刪除「{name}」的草稿與它已上傳的檔案，之後不再提供新的試跑；實際儲存清理由平台處理。
              沒有回收桶也沒有保留期，無法復原。已經跑過的試跑紀錄及其快照不受影響。
              其他測試題與小工具版本都還在；若也要刪除小工具，需回到資產庫另外處理。
            </>
          }
          pending={remove.isPending}
          disabled={checking}
          disabledReasonId={`delete-read-${testCaseId}`}
          onAsk={() => remove.reset()}
          onConfirm={onDelete}
          label="刪除整個測試題"
          confirmLabel="確認刪除整個測試題"
        />
      </p>
      {checking && (
        <p id={`delete-read-${testCaseId}`} role="status">
          正在核對「{name}」的最新內容，讀取完成後才能再次刪除；連線中斷時會等待恢復。
        </p>
      )}
      {remove.isPending && (
        <p role="status">
          正在送出或核對「{name}」的刪除結果；若連線中斷，核對會等待恢復。完成前不會自動重送。
        </p>
      )}
    </>
  );
}

export function TestCaseDeletionResult({
  name,
  remove,
  resultRef,
  verificationPaused,
}: {
  name: string;
  remove: ReturnType<typeof useDeleteTestCase>;
  resultRef: Ref<HTMLElement>;
  verificationPaused: boolean;
}) {
  if (!remove.isSuccess && !remove.error) return null;
  return (
    <section ref={resultRef} tabIndex={-1} aria-label="刪除測試題結果">
      {remove.isSuccess ? (
        <>
          <h1>已刪除「{name}」</h1>
          <p role="status">
            草稿與它的 {remove.data.datasets_deleted} 個上傳檔案已停止提供。實際儲存清理由平台處理。
          </p>
          <p className="note">
            <strong>快照與歷史試跑紀錄不受影響</strong>
            ：保留當時凍結的 Prompt、驗收條件，以及每個檔案的名稱與內容雜湊。
            那些試跑紀錄仍可追溯，只是不再可重現。其他測試題與小工具版本不受影響。
          </p>
        </>
      ) : (
        <>
          <p className="note">測試題：{name}</p>
          {verificationPaused && (
            <p role="status">等待連線以重新讀取「{name}」；目前無法確認最新內容。</p>
          )}
          <MutationError
            error={remove.error}
            what="刪除這個測試題"
            fallback="刪除沒有成功，可以再試一次。"
            unknown={`「${name}」的刪除結果尚未確認。請核對重新讀取的結果；仍可檢視時，再自行決定是否刪除。`}
          />
        </>
      )}
      <p>
        <Link to="/lab/test-cases">回到測試題列表</Link>
      </p>
    </section>
  );
}

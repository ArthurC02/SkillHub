import { useRef } from "react";
import { Link } from "@tanstack/react-router";
import { ReadFailure } from "../../../../shared/ui/LoginRequired";
import { isWriteResultUnknown } from "../../lab.service";
import type { useConfirmAndStartRun } from "../../lab.service";
import type { PreflightResponse } from "../../lab.service";
import { blockedSentence, startFailureSentence } from "../preflight.model";
import { useContinuationFocus } from "../../../../shared/ui/useContinuationFocus";

export function RunStartOutcome({
  start,
  skill,
  version,
  against,
}: {
  start: ReturnType<typeof useConfirmAndStartRun>;
  skill: string;
  version: string;
  against?: string;
}) {
  const runId = start.data?.run_id ?? "";
  const message = startFailureSentence(start.error);
  const resultTarget = useRef<HTMLElement>(null);
  const unknown = Boolean(start.error) && isWriteResultUnknown(start.error);
  const submittedVersion = start.variables?.versionId;
  const current = submittedVersion === version;

  useContinuationFocus(
    String(start.submittedAt),
    current && !start.isPending && Boolean(runId || start.error),
    resultTarget,
  );
  const bindResultTarget = (element: HTMLElement | null) => {
    resultTarget.current = element;
  };

  if (!start.submittedAt) return null;

  return (
    <section aria-label="試跑建立結果">
      {!current && (
        <p className="notice">
          這是先前選擇版本的建立結果；尚未用目前版本送出新的建立要求。
          <Link
            to="/skills/$skillId/versions/$versionId"
            params={{ skillId: skill, versionId: submittedVersion! }}
            tabIndex={0}
          >
            檢視先前選擇的版本
          </Link>
        </p>
      )}
      <ReadFailure error={start.error} what="試跑紀錄">
        <p ref={bindResultTarget} role="alert" tabIndex={-1}>
          {message}
        </p>
      </ReadFailure>
      {unknown && (
        <p>
          <Link to="/workspace/runs" tabIndex={0}>
            查看試跑紀錄
          </Link>
        </p>
      )}

      {runId ? (
        <>
          <p role="status">試跑紀錄已建立。</p>
          <p>
            <Link ref={bindResultTarget} to="/runs/$runId" params={{ runId }} tabIndex={0}>
              查看這次試跑的進度與結果
            </Link>
            <span className="note">
              試跑紀錄 ID：<code>{runId}</code>
            </span>
          </p>
          {against && (
            <p>
              <Link to="/runs/$runId/compare" params={{ runId }} search={{ against }} tabIndex={0}>
                和改版前的那次試跑逐條比較
              </Link>
              ：評估完成後，兩次試跑的每條驗收條件會並排列出。
            </p>
          )}
        </>
      ) : null}
      {start.isPending && (
        <p role="status">
          正在確認權限並建立這次試跑；收到結果後會提供前往本次試跑的連結。送出後離開此頁不代表取消，若已離開請到試跑活動核對。
        </p>
      )}
    </section>
  );
}

export function RunStartControl({
  start,
  version,
  hash,
  blocked,
  ceiling,
}: {
  start: ReturnType<typeof useConfirmAndStartRun>;
  version: string;
  hash: string;
  blocked: PreflightResponse["blocked"];
  ceiling?: number;
}) {
  const current = start.variables?.versionId === version;
  const unknown = Boolean(start.error) && isWriteResultUnknown(start.error);
  return (
    <>
      {current && start.data ? null : blocked ? (
        <p role="alert" className="notice">
          {blockedSentence(blocked, ceiling)}
        </p>
      ) : (
        <>
          <button
            type="button"
            className="action"
            disabled={start.isPending}
            onClick={() => start.mutate({ versionId: version, summaryHash: hash })}
          >
            {start.isPending
              ? "開始中…"
              : unknown
                ? current
                  ? "核對後仍要再次開始試跑"
                  : "核對後用目前版本建立新的試跑"
                : "我確認以上權限,開始試跑"}
          </button>
        </>
      )}
      <p>不同意就不要按下按鈕:未確認的試跑紀錄不會被建立。</p>
    </>
  );
}

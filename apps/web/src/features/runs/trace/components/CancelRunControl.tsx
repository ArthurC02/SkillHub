import { ReadFailure } from "../../../../shared/ui/LoginRequired";
import { ApiError, isInAppWords, isWriteResultUnknown } from "../../../../core/api/client";
import { useEffect, useId, useRef, useState } from "react";
import { useCancelRun } from "../../runs.service";
import { IN_FLIGHT_RUN_STATUSES } from "../../trace.service";
import { useContinuationFocus } from "../../../../shared/ui/useContinuationFocus";

export const CANCELLABLE = IN_FLIGHT_RUN_STATUSES;

function cancelFailureSentence(error: unknown): string {
  if (isWriteResultUnknown(error))
    return "取消結果尚未確認。平台可能已收到要求；請先核對本頁的試跑狀態，再決定是否再次取消。";
  if (error instanceof ApiError && error.status === 409)
    return "這次試跑已經結束，沒有東西可以取消。";
  if (error instanceof ApiError && error.status === 404) return "找不到這次試跑。";
  return "取消要求未被接受，請確認目前狀態後再試。";
}

function cancellationActionLabel(unknownOutcome: boolean, unconfirmedRecord: boolean): string {
  if (unknownOutcome) return "核對後仍要再次取消";
  return unconfirmedRecord ? "仍要送出取消要求" : "取消這次試跑";
}

type CancelRunControlProps = {
  runId: string;
  status?: string;
  cancelRequestedAt?: string;
  recordUnconfirmed?: boolean;
};

function hasCancellationRecord(at: unknown) {
  return typeof at === "string" && Number.isFinite(Date.parse(at));
}

export function CancelRunControl(props: CancelRunControlProps) {
  const cancel = useCancelRun(props.runId);
  const resultTarget = useRef<HTMLDivElement>(null);
  const cancellable = CANCELLABLE.has(props.status ?? "");
  const recorded = hasCancellationRecord(props.cancelRequestedAt);
  const active =
    cancellable || recorded || cancel.isPending || Boolean(cancel.error || cancel.data);
  useContinuationFocus(
    cancel.submittedAt ? String(cancel.submittedAt) : undefined,
    recorded || (!cancel.isPending && Boolean(cancel.error || cancel.data)),
    resultTarget,
  );
  return (
    <div
      ref={resultTarget}
      role={active ? "group" : undefined}
      aria-label={active ? "取消試跑操作" : undefined}
      tabIndex={active ? -1 : undefined}
    >
      {cancel.isPending && <p role="status">正在送出取消要求並核對試跑狀態…</p>}
      <CancelRunAction {...props} cancel={cancel} />
    </div>
  );
}

function CancelRunAction({
  runId,
  status,
  cancelRequestedAt,
  recordUnconfirmed = false,
  cancel,
}: CancelRunControlProps & {
  cancel: ReturnType<typeof useCancelRun>;
}) {
  const [confirming, setConfirming] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const scopeId = useId();
  useEffect(() => {
    if (!confirming && restoreFocus.current) {
      restoreFocus.current = false;
      trigger.current?.focus();
    }
  }, [confirming]);
  const unknown = Boolean(cancel.error) && isWriteResultUnknown(cancel.error);
  const acknowledged = cancel.isSuccess && cancel.data.run_id.toLowerCase() === runId.toLowerCase();
  const note = cancel.data?.note;
  const message = acknowledged ? (note && isInAppWords(note) ? note : "已送出取消要求。") : "";
  const requestRecorded = acknowledged || hasCancellationRecord(cancelRequestedAt);
  const confirmCancel = () =>
    cancel.mutate(undefined, {
      onSettled: () => setConfirming(false),
    });
  const failure =
    cancel.error && !requestRecorded ? (
      <ReadFailure error={cancel.error} what="取消這次試跑">
        <p role="alert">{cancelFailureSentence(cancel.error)}</p>
      </ReadFailure>
    ) : null;

  if (!status || !CANCELLABLE.has(status))
    return (
      <>
        {failure}
        {requestRecorded && <p role="status">{message || "平台已記錄取消要求。"}</p>}
      </>
    );
  if (requestRecorded)
    return (
      <p role="status">
        {message || "平台已收到取消要求；停止與清理仍需時間，請等候試跑狀態更新。"}
      </p>
    );
  const recordWarning = recordUnconfirmed ? (
    <p role="status">
      目前無法確認平台是否已記錄取消要求。可先重新讀取這次試跑，或仍送出取消要求。
    </p>
  ) : null;
  if (!confirming) {
    return (
      <>
        {recordWarning}
        <p>
          <button ref={trigger} type="button" onClick={() => setConfirming(true)}>
            {cancellationActionLabel(unknown, recordUnconfirmed)}
          </button>
        </p>
        {failure}
      </>
    );
  }
  return (
    <div>
      {recordWarning}
      <p className="note" id={scopeId}>
        已開始的 Sandbox 仍要等平台完成停止與清理。
      </p>
      <button
        type="button"
        className="destructive"
        autoFocus
        aria-describedby={scopeId}
        disabled={cancel.isPending}
        onClick={confirmCancel}
      >
        {cancel.isPending ? "處理取消要求中…" : "確認取消"}
      </button>{" "}
      <button
        type="button"
        disabled={cancel.isPending}
        onClick={() => {
          restoreFocus.current = true;
          setConfirming(false);
        }}
      >
        返回
      </button>
      {failure}
    </div>
  );
}

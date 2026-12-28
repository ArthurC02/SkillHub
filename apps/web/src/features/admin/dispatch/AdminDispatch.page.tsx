import { useEffect, useRef, useState } from "react";
import { dispatchState } from "../admin.model";
import {
  useDispatchHalt,
  useDispatchStatus,
  useProviderMaintenance,
  type DispatchStatus,
} from "../admin.service";
import { Loading } from "../../../shared/ui/Loading";
import { ReadFailure } from "../../../shared/ui/LoginRequired";
import { Timestamp } from "../../../shared/ui/Timestamp";
import { AdminPage } from "../components/AdminPage";
import { ActionForm } from "../components/ActionForm";
import { NodeMaintenance } from "./components/NodeMaintenance";

const HALT_SOURCE: Record<string, string> = {
  p1_incident: "P1 事故：只有人能解除",
  orphan_threshold: "孤兒門檻：連續兩輪低於門檻會自動解除",
  maintenance: "節點維護：只能在下方「節點維護」結束",
};

function haltTargetLabel(target: string) {
  return target === "pool" ? "整個叢集" : "節點 " + target;
}

function DispatchOverview({ status }: { status: DispatchStatus }) {
  const state = dispatchState(status);
  return (
    <>
      <section aria-labelledby="admin-dispatch-state">
        <h2 id="admin-dispatch-state">目前派送</h2>
        <p role="status">
          <span
            className={
              "badge " +
              (state === "stopped"
                ? "badge-danger"
                : state === "partial"
                  ? "badge-warning"
                  : "badge-positive")
            }
          >
            {state === "stopped"
              ? "停止派送"
              : state === "partial"
                ? "部分節點停止派送"
                : "正在派送"}
          </span>
        </p>
        <p className="note">
          {state === "stopped"
            ? "目前沒有節點可接新的 Run。"
            : state === "partial"
              ? "其他節點仍可派送；下列煞車仍在生效。"
              : "平台可派送新的 Run。"}
        </p>
      </section>
      <section aria-labelledby="admin-dispatch-halts">
        <h2 id="admin-dispatch-halts">生效中的煞車</h2>
        {status.halts.length === 0 ? (
          <p>
            {state === "stopped" ? "未列出煞車，請確認節點設定與平台狀態。" : "沒有生效中的煞車。"}
          </p>
        ) : (
          <ul className="download-list">
            {status.halts.map((halt) => (
              <li className="download-item" key={halt.target + "-" + halt.source}>
                <p>
                  <strong>{haltTargetLabel(halt.target)}</strong>
                </p>
                <p className="badge-row">
                  <span className="badge">{HALT_SOURCE[halt.source] ?? halt.source}</span>
                </p>
                <p>理由：{halt.reason}</p>
                {halt.source === "orphan_threshold" && (
                  <p>
                    {halt.clear_rounds == null
                      ? "自動解除進度未回報；請重新整理派送狀態確認。"
                      : `已連續 ${halt.clear_rounds}／2 輪低於門檻。`}
                  </p>
                )}
                <p>
                  宣告於 <Timestamp at={halt.declared_at} />
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function liftScope(target: string, halts: DispatchStatus["halts"]) {
  const staysOut = halts.some((halt) => halt.target === target && halt.source === "maintenance");
  return (
    "將解除" +
    haltTargetLabel(target) +
    "的煞車；符合條件的 Run 會再次派送，其他煞車不受影響。" +
    (staysOut ? "這個節點仍在維護中，解除後仍不接新的 Run。" : "")
  );
}

function LiftHalt({
  status,
  lift,
  declarePending,
}: {
  status: ReturnType<typeof useDispatchStatus>;
  lift: ReturnType<typeof useDispatchHalt>;
  declarePending: boolean;
}) {
  const [liftTarget, setLiftTarget] = useState("");
  const allHalts = status.data?.halts ?? [];
  const halts = allHalts.filter((halt) => halt.source !== "maintenance");
  const selectedHalt = halts.find((halt) => halt.target === liftTarget);
  const readBlockedReason = status.isFetching
    ? "正在重新讀取派送狀態，完成後才能恢復派送。"
    : status.error
      ? "派送狀態尚未確認，重新整理後才能恢復派送。"
      : undefined;
  if (halts.length === 0) return null;
  return (
    <>
      {status.error && (
        <p className="note">
          派送狀態尚未確認，暫時無法解除煞車；原本的欄位先保留，狀態恢復後再核對。
        </p>
      )}
      <section aria-labelledby="admin-dispatch-lift" hidden={Boolean(status.error)}>
        <h2 id="admin-dispatch-lift">解除煞車</h2>
        <p className="note">
          解除前先重新整理狀態，並確認：觸發條件已消失、證據已保存、處置已記錄。
        </p>
        <div className="field">
          <label htmlFor="admin-halt-lift-target">要解除的對象</label>
          <select
            id="admin-halt-lift-target"
            value={selectedHalt?.target ?? ""}
            onChange={(event) => {
              setLiftTarget(event.target.value);
              lift.reset();
            }}
            disabled={lift.isPending || declarePending || Boolean(readBlockedReason)}
            aria-describedby={readBlockedReason ? "admin-halt-lift-why" : undefined}
          >
            <option value="">請選擇生效中的煞車</option>
            {halts.map((halt) => (
              <option value={halt.target} key={halt.target}>
                {haltTargetLabel(halt.target)} · {HALT_SOURCE[halt.source] ?? halt.source}
              </option>
            ))}
          </select>
        </div>
        <ActionForm
          key={
            selectedHalt
              ? [
                  selectedHalt.target,
                  selectedHalt.source,
                  selectedHalt.reason,
                  selectedHalt.declared_at,
                ].join("|")
              : ""
          }
          id="admin-halt-lift"
          submitLabel="恢復派送"
          pending={lift.isPending}
          error={lift.error}
          contextKey={selectedHalt?.target ?? ""}
          ready={Boolean(selectedHalt) && !declarePending && !readBlockedReason}
          blockedReason={
            readBlockedReason ?? (declarePending ? "正在停止派送，完成後才能恢復派送。" : undefined)
          }
          confirmationScope={selectedHalt && liftScope(selectedHalt.target, allHalts)}
          confirmationLabel="確認恢復派送"
          onSubmit={(note) => {
            if (selectedHalt) {
              lift.mutate({
                note,
                provider: selectedHalt.target === "pool" ? undefined : selectedHalt.target,
              });
            }
          }}
        />
      </section>
    </>
  );
}

function LiftResult({
  lift,
  status,
}: {
  lift: ReturnType<typeof useDispatchHalt>;
  status: ReturnType<typeof useDispatchStatus>;
}) {
  const result = useRef<HTMLParagraphElement>(null);
  const target = lift.variables?.provider ?? "pool";
  const onTarget = status.data?.halts.filter((halt) => halt.target === target) ?? [];
  const stillHalted = onTarget.some((halt) => halt.source !== "maintenance");
  const inMaintenance = onTarget.some((halt) => halt.source === "maintenance");
  const verified =
    lift.isSuccess && Boolean(status.data) && !status.error && !status.isFetching && !stillHalted;

  useEffect(() => {
    if (lift.isSuccess) result.current?.focus();
  }, [lift.isSuccess]);

  if (!lift.isSuccess) return null;
  return (
    <p
      id="admin-dispatch-lift-result"
      ref={result}
      tabIndex={-1}
      className={`notice ${verified ? "notice-success" : "notice-warning"}`}
      role="status"
    >
      解除{haltTargetLabel(target)}煞車的請求已完成。
      {status.isFetching
        ? "正在重新讀取派送狀態。"
        : status.error
          ? "目前派送狀態無法重新讀取；請稍後核對，暫勿假定已恢復派送。"
          : !status.data
            ? "目前尚未取得派送狀態；請稍後核對，暫勿假定已恢復派送。"
            : stillHalted
              ? "目前仍列有這個對象的煞車；請核對來源與理由，再決定後續處置。"
              : inMaintenance
                ? "這個節點的煞車已解除，但仍在維護中，不接新的 Run。"
                : "這個對象已不在生效中的煞車清單；請核對上方目前派送狀態。"}
    </p>
  );
}

export function AdminDispatch() {
  const status = useDispatchStatus();
  const declare = useDispatchHalt("PUT");
  const lift = useDispatchHalt("DELETE");
  const maintenance = useProviderMaintenance();
  const refreshing = status.isFetching || maintenance.isFetching;
  const [provider, setProvider] = useState("");
  const target = provider.trim() || undefined;

  return (
    <AdminPage heading="派送煞車">
      {status.isPending && <Loading what="派送狀態" />}
      <ReadFailure error={status.error} what="派送狀態" />
      <p className="note">
        {status.data && !status.error && (
          <>
            派送狀態上次取得於 <Timestamp at={status.dataUpdatedAt} relative />。{" "}
          </>
        )}
        <button
          type="button"
          disabled={refreshing}
          onClick={() => {
            void status.refetch();
            void maintenance.refetch();
          }}
        >
          {refreshing ? "重新整理中…" : "重新整理派送狀態"}
        </button>
      </p>
      {status.data && !status.error && <DispatchOverview status={status.data} />}
      <LiftResult lift={lift} status={status} />
      {status.data && <LiftHalt status={status} lift={lift} declarePending={declare.isPending} />}

      <section aria-labelledby="admin-dispatch-declare">
        <h2 id="admin-dispatch-declare">宣告 P1 煞車</h2>
        <div className="field">
          <label htmlFor="admin-halt-provider">要停止的節點名稱（留空是整個叢集）</label>
          <input
            id="admin-halt-provider"
            value={provider}
            onChange={(event) => {
              setProvider(event.target.value);
              declare.reset();
            }}
            readOnly={declare.isPending || lift.isPending}
          />
        </div>
        <p id="admin-halt-declare-scope" className="notice notice-warning">
          {target
            ? `本次停止範圍：節點 ${target}。該節點不再接收新 Run；清理會停下以保留現場。`
            : "本次停止範圍：整個叢集。新的 Run 將無法建立或派送；清理會停下以保留現場。"}
        </p>
        <ActionForm
          id="admin-halt-declare"
          submitLabel="停止派送"
          pending={declare.isPending}
          error={declare.error}
          done={declare.data?.note}
          contextKey={target ?? "pool"}
          tone="caution"
          ready={!lift.isPending}
          blockedReason={
            lift.isPending
              ? "正在解除煞車，完成後才能停止派送。"
              : "先填宣告理由；節點名稱可以留空，代表停止整個叢集。"
          }
          onSubmit={(note) => {
            lift.reset();
            declare.mutate({ note, provider: target });
          }}
        />
      </section>
      <NodeMaintenance nodes={maintenance} />
    </AdminPage>
  );
}

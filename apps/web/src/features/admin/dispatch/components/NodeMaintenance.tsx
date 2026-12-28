import { useEffect, useRef, useState } from "react";
import {
  useMaintenanceChange,
  type MaintenanceBlocker,
  type ProviderMaintenance,
  type useProviderMaintenance,
} from "../../admin.service";
import { Loading } from "../../../../shared/ui/Loading";
import { ReadFailure } from "../../../../shared/ui/LoginRequired";
import { Timestamp } from "../../../../shared/ui/Timestamp";
import { ActionForm } from "../../components/ActionForm";

function unreadableNames(node: ProviderMaintenance) {
  const missing = [
    node.open_attempts === undefined && "未結束的執行嘗試數",
    node.uncleaned_runs === undefined && "清理未完成的 Run 數",
    node.resources_on_node === undefined && "節點上佔著資源的 Run 數",
  ].filter(Boolean);
  return missing.length > 0 ? missing.join("、") : "有些狀態";
}

function blockerSentence(blocker: MaintenanceBlocker, node: ProviderMaintenance) {
  switch (blocker) {
    case "not_in_maintenance":
      return "還沒有開始維護；要移除這個節點，先在下方開始維護，停止派新的 Run 給它。";
    case "incident_held":
      return "有 P1 事故煞車，清理暫停以保留現場；由人解除煞車後，清理才會繼續。";
    case "open_attempts":
      return `還有沒結束的執行嘗試（數量：${node.open_attempts ?? "讀不到"}）；平台會繼續追蹤到結束，之後重新整理就不再列出。`;
    case "uncleaned_runs":
      return `還有清理沒完成的 Run（數量：${node.uncleaned_runs ?? "讀不到"}）；${
        node.blockers.includes("incident_held") ? "事故煞車解除後" : "平台"
      }會繼續清理，完成後重新整理就不再列出。`;
    case "resources_on_node":
      return `節點回報仍有 Run 佔著資源，含已停止的容器（數量：${node.resources_on_node ?? "讀不到"}）；清理掉之前不要移除這台機器。`;
    case "unreadable":
      return `${unreadableNames(node)}讀不到；平台不把讀不到當成 0，請重新整理，仍讀不到就先不要移除節點。`;
  }
}

function NodeList({ providers }: { providers: ProviderMaintenance[] }) {
  if (providers.length === 0) return <p>沒有列出任何節點，請確認節點設定與平台狀態。</p>;
  return (
    <ul className="download-list">
      {providers.map((node) => (
        <li className="download-item" key={node.provider}>
          <p>
            <strong>節點 {node.provider}</strong>
          </p>
          <p className="badge-row">
            <span className="badge">{node.maintenance ? "維護中" : "未維護"}</span>
            {!node.configured && <span className="badge">已不在部署的節點清單</span>}
          </p>
          {node.maintenance && (
            <p>
              理由：{node.maintenance.reason}（開始於 <Timestamp at={node.maintenance.since} />）
            </p>
          )}
          {node.retirable ? (
            <p>平台在這個節點上已經沒有任何東西；移除前仍要自己核對要拆的機器就是這一台。</p>
          ) : (
            <ul>
              {node.blockers.map((blocker) => (
                <li key={blocker}>{blockerSentence(blocker, node)}</li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ul>
  );
}

function ChangeResult({
  change,
  nodes,
}: {
  change: ReturnType<typeof useMaintenanceChange>;
  nodes: ReturnType<typeof useProviderMaintenance>;
}) {
  const result = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (change.isSuccess) result.current?.focus();
  }, [change.isSuccess]);

  if (!change.isSuccess) return null;
  const { method, provider } = change.variables;
  const reread = !nodes.error && !nodes.isFetching;
  return (
    <p
      ref={result}
      tabIndex={-1}
      className={`notice ${reread ? "notice-success" : "notice-warning"}`}
      role="status"
    >
      {method === "PUT" ? "開始" : "結束"}節點 {provider} 維護的請求已完成。
      {nodes.isFetching
        ? "正在重新讀取節點狀態。"
        : nodes.error
          ? "節點狀態無法重新讀取，請稍後核對。"
          : "請核對上方這個節點目前的狀態。"}
    </p>
  );
}

function ChangeMaintenance({ nodes }: { nodes: ReturnType<typeof useProviderMaintenance> }) {
  const change = useMaintenanceChange();
  const [target, setTarget] = useState("");
  const providers = nodes.data ?? [];
  const selected = providers.find((node) => node.provider === target);
  const ending = Boolean(selected?.maintenance);
  const readBlockedReason = nodes.isFetching
    ? "正在重新讀取節點狀態，完成後才能送出。"
    : nodes.error
      ? "節點狀態尚未確認，重新整理後才能送出。"
      : undefined;
  return (
    <>
      <ChangeResult change={change} nodes={nodes} />
      <div hidden={Boolean(nodes.error)}>
        <h3>開始或結束維護</h3>
        <div className="field">
          <label htmlFor="admin-maintenance-target">要操作的節點</label>
          <select
            id="admin-maintenance-target"
            value={selected?.provider ?? ""}
            onChange={(event) => {
              setTarget(event.target.value);
              change.reset();
            }}
            disabled={change.isPending || Boolean(readBlockedReason)}
            aria-describedby={readBlockedReason ? "admin-maintenance-why" : undefined}
          >
            <option value="">請選擇節點</option>
            {providers.map((node) => (
              <option value={node.provider} key={node.provider}>
                節點 {node.provider} · {node.maintenance ? "維護中" : "未維護"}
              </option>
            ))}
          </select>
        </div>
        <ActionForm
          key={[target, selected?.maintenance?.since, selected?.maintenance?.reason].join("|")}
          id="admin-maintenance"
          submitLabel={ending ? "結束維護" : "開始維護"}
          pending={change.isPending}
          error={change.error}
          contextKey={target}
          tone="caution"
          ready={Boolean(selected) && !readBlockedReason}
          blockedReason={readBlockedReason}
          confirmationScope={
            ending
              ? `將結束節點 ${target} 的維護；事故或自動煞車不受影響，沒有其他煞車時它會再接新的 Run。`
              : undefined
          }
          confirmationLabel="確認結束維護"
          onSubmit={(note) => {
            if (selected)
              change.mutate({
                method: ending ? "DELETE" : "PUT",
                provider: selected.provider,
                note,
              });
          }}
        />
      </div>
    </>
  );
}

export function NodeMaintenance({ nodes }: { nodes: ReturnType<typeof useProviderMaintenance> }) {
  return (
    <section aria-labelledby="admin-dispatch-maintenance">
      <h2 id="admin-dispatch-maintenance">節點維護</h2>
      <p className="note">
        維護只讓選定的節點不接新的 Run；其他節點照常接，這個節點上已經在跑的 Run 會照常跑完。
      </p>
      {nodes.isPending && <Loading what="節點維護狀態" />}
      <ReadFailure error={nodes.error} what="節點維護狀態" />
      {nodes.data && !nodes.error && <NodeList providers={nodes.data} />}
      {nodes.data && <ChangeMaintenance nodes={nodes} />}
    </section>
  );
}

import { useRun } from "../../runs.service";
import { runCleanupBadge } from "../../runs.model";

export function RunCleanupStatus({ runId }: { runId: string }) {
  const run = useRun(runId);
  if (run.error || !run.data?.cleanup_status) return null;
  const { cleanup_status } = run.data;
  return (
    <p className="badge-row">
      <span className={runCleanupBadge(cleanup_status.value)}>
        清理狀態：{cleanup_status.label}
      </span>{" "}
      <span className="note">{cleanup_status.note}</span>
    </p>
  );
}

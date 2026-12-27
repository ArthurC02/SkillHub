import type { Labelled } from "../../../core/api/types";
import { StateIcon } from "../../../shared/ui/StateIcon";
import { VERDICT_BADGE } from "./RunVerdict.model";

export function RunVerdict({ verdict }: { verdict: Labelled }) {
  const badge = Object.hasOwn(VERDICT_BADGE, verdict.value)
    ? VERDICT_BADGE[verdict.value]
    : undefined;
  return (
    <>
      <span className={badge ?? "badge badge-unverified"}>
        {verdict.value === "met" ? (
          <StateIcon state="pass" />
        ) : verdict.value === "not_met" ? (
          <StateIcon state="fail" />
        ) : (
          <StateIcon state="unknown" />
        )}
        任務判定：{verdict.label}
      </span>
      {!badge && <span className="note">{verdict.note}</span>}
    </>
  );
}

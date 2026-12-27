import { useEffect, useRef } from "react";
import { Link } from "@tanstack/react-router";
import {
  useDecideProposal,
  usePlatformAgentProposal,
  type PlatformAgentProposalDetail,
} from "../../admin.service";
import { Loading } from "../../../../shared/ui/Loading";
import { RecordReadFailure } from "../../components/RecordReadFailure";
import { Timestamp } from "../../../../shared/ui/Timestamp";
import { ActionForm } from "../../components/ActionForm";
import {
  PROPOSAL_STATUS,
  PROPOSAL_TIER,
  actionLabel,
  previewLine,
  batchLimitLine,
} from "./proposalLabels";
import "./ProposalDetail.css";

const DECISIONS = [
  { decision: "approve", label: "核准並執行" },
  { decision: "reject", label: "駁回" },
] as const;

const DECIDED = {
  approve: "已核准。",
  reject: "已駁回。",
};

const PREVIEW_NOTE = "這是提出時的預覽；執行時會重新檢查，實際筆數可能不同。";

function Decide({
  proposal,
  decide,
}: {
  proposal: PlatformAgentProposalDetail;
  decide: ReturnType<typeof useDecideProposal>;
}) {
  const impact = proposal.preview.counts.map(previewLine).join("；");
  const batchLimit = batchLimitLine(proposal.preview.batch_limit);
  return (
    <>
      {DECISIONS.map(({ decision, label }) => (
        <ActionForm
          key={decision}
          id={`admin-proposal-${decision}`}
          submitLabel={label}
          tone={decision === "approve" && proposal.tier === "destructive" ? "caution" : undefined}
          confirmationScope={
            decision === "approve" && proposal.tier === "destructive" ? (
              <>
                <strong>這次會處理：</strong>
                {actionLabel(proposal.action)}；{impact}。
                {batchLimit && (
                  <>
                    <br />
                    {batchLimit}
                  </>
                )}
                <br />
                {PREVIEW_NOTE}
                <br />
                <strong>能救回多久：</strong>此頁沒有復原功能；資料一旦清除，不能從這裡救回。
                <br />
                <strong>不受影響：</strong>其他待審提案不受影響。
                <br />
                <strong>另外要刪：</strong>其他維運工作須另行核准，這次不包含。
              </>
            ) : undefined
          }
          confirmationLabel="確認核准這個提案"
          pending={decide.isPending}
          error={decide.error}
          contextKey={JSON.stringify([
            proposal.id,
            decision,
            proposal.action,
            proposal.tier,
            impact,
            batchLimit,
          ])}
          onSubmit={(note) => decide.mutate({ id: proposal.id, decision, note })}
        />
      ))}
    </>
  );
}

function Outcome({ proposal }: { proposal: PlatformAgentProposalDetail }) {
  return (
    <>
      {proposal.decided_at && (
        <p>
          <Timestamp at={proposal.decided_at} /> 營運者
          {proposal.status === "rejected" ? "駁回" : "核准"}：{proposal.decision_note}
        </p>
      )}
      {proposal.started_at && (
        <p>
          <Timestamp at={proposal.started_at} /> 開始執行
        </p>
      )}
      {proposal.finished_at && proposal.status !== "rejected" && (
        <p>
          <Timestamp at={proposal.finished_at} /> {PROPOSAL_STATUS[proposal.status]}
          {proposal.outcome && `：${proposal.outcome}`}
        </p>
      )}
    </>
  );
}

export function ProposalDetail({ id }: { id: string }) {
  const detail = usePlatformAgentProposal(id);
  const decide = useDecideProposal();
  const result = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (decide.isSuccess) {
      result.current?.focus();
      result.current?.scrollIntoView?.({ block: "center" });
    }
  }, [decide.isSuccess]);
  const proposal = detail.data;
  const batchLimit = batchLimitLine(proposal?.preview.batch_limit);
  return (
    <section aria-labelledby="admin-proposal-heading">
      <h2 id="admin-proposal-heading" tabIndex={-1}>
        這個提案
      </h2>
      <p>
        <Link
          to="/admin/agents"
          search={(prev) => ({
            status: prev.status,
            proposal_view: prev.proposal_view,
            proposal_offset: prev.proposal_offset,
          })}
        >
          回到提案
        </Link>
      </p>
      {detail.isPending && <Loading what="這個提案" paused={detail.fetchStatus === "paused"} />}
      {decide.isSuccess && (
        <p
          id="admin-proposal-result"
          ref={result}
          tabIndex={-1}
          className="notice notice-success"
          role="status"
        >
          {proposal ? actionLabel(proposal.action) : `提案 ${id}`}：
          {DECIDED[decide.variables.decision]}
        </p>
      )}
      <RecordReadFailure query={detail} what="這個提案" focusTarget="admin-proposal-heading" />
      {proposal && !detail.error && (
        <>
          <p>
            <strong>{actionLabel(proposal.action)}</strong>
          </p>
          <p className="badge-row">
            <span className="badge">{PROPOSAL_STATUS[proposal.status]}</span>
            <span className={proposal.tier === "destructive" ? "badge badge-danger" : "badge"}>
              {PROPOSAL_TIER[proposal.tier]}
            </span>
          </p>
          <p>{proposal.reason}</p>
          <h3>提出時的預覽</h3>
          <p className="note">{PREVIEW_NOTE}</p>
          <ul>
            {proposal.preview.counts.map((item) => (
              <li key={item.key}>{previewLine(item)}</li>
            ))}
          </ul>
          {batchLimit && <p className="note">{batchLimit}</p>}
          <h3>依據</h3>
          <ul>
            {proposal.cites.map((cite) => (
              <li key={cite}>
                <code className="proposal-cite">{cite}</code>
              </li>
            ))}
          </ul>
          <p>
            <Link to="/admin/agents" search={{ run: proposal.run_id }}>
              查看提出這個提案的執行
            </Link>
          </p>
          <h3>經過</h3>
          <p>
            <Timestamp at={proposal.proposed_at} /> 由 {proposal.agent} 提出
          </p>
          <Outcome proposal={proposal} />
          {proposal.status === "proposed" && !decide.isSuccess && (
            <>
              <h3>決定</h3>
              <p className="note">
                <Timestamp at={proposal.expires_at} /> 前沒有核准就作廢。
              </p>
              <Decide proposal={proposal} decide={decide} />
            </>
          )}
        </>
      )}
    </section>
  );
}

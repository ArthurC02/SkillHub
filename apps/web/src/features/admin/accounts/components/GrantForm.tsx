import { useRef, useState } from "react";
import { isWriteResultUnknown } from "../../../../core/api/client";
import { useGrantCredits } from "../../admin.service";
import { ActionForm } from "../../components/ActionForm";

const OUT_OF_RANGE = "點數超出可精確計算的範圍，請調整金額。";

function refusedAmount(amount: string, valid: boolean, outOfRange: boolean) {
  if (amount.trim() === "" || valid) return undefined;
  return outOfRange ? OUT_OF_RANGE : "點數要填整數，而且不能是 0。";
}

export function GrantForm({
  workspaceId,
  ledgerReady,
}: {
  workspaceId: string;
  ledgerReady: boolean;
}) {
  const grant = useGrantCredits(workspaceId);
  const [amount, setAmount] = useState("");
  const submissionKey = useRef(crypto.randomUUID());
  const credits = Number(amount);
  const outOfRange = Number.isInteger(credits) && !Number.isSafeInteger(credits);
  const valid = amount.trim() !== "" && Number.isSafeInteger(credits) && credits !== 0;
  const amountProblem = refusedAmount(amount, valid, outOfRange);
  const correction = credits < 0;
  const uncertain = Boolean(grant.error && isWriteResultUnknown(grant.error));
  return (
    <>
      <h3>{correction ? "更正點數" : "授予點數"}</h3>
      <ActionForm
        id="admin-grant"
        submitLabel={correction ? "扣減點數" : "授予"}
        pending={grant.isPending}
        readOnlyNote={grant.isPending || uncertain}
        error={grant.error}
        ready={valid && ledgerReady}
        blockedReason={
          !ledgerReady
            ? `要等最新餘額讀取完成，才可${correction ? "更正" : "授予"}點數。`
            : outOfRange
              ? OUT_OF_RANGE
              : undefined
        }
        done={
          grant.data &&
          (grant.data.amount_credits < 0
            ? `已扣減 ${-grant.data.amount_credits} 點，餘額現在是 ${grant.data.balance_credits} 點。`
            : `已授予 ${grant.data.amount_credits} 點，餘額現在是 ${grant.data.balance_credits} 點。`)
        }
        contextKey={`${workspaceId}:${amount}`}
        onSubmit={(reason) =>
          grant.mutate(
            { amount_credits: credits, reason, idempotency_key: submissionKey.current },
            {
              onSuccess: () => {
                submissionKey.current = crypto.randomUUID();
              },
            },
          )
        }
      >
        <div className="field">
          <label htmlFor="admin-grant-amount">點數（整數，不能是 0；負數是更正）</label>
          <input
            id="admin-grant-amount"
            type="number"
            step={1}
            value={amount}
            onChange={(event) => {
              setAmount(event.target.value);
              submissionKey.current = crypto.randomUUID();
              grant.reset();
            }}
            readOnly={grant.isPending || uncertain}
            aria-invalid={amountProblem !== undefined}
            aria-describedby={amountProblem ? "admin-grant-amount-problem" : undefined}
          />
          {amountProblem && (
            <p id="admin-grant-amount-problem" className="note" hidden={outOfRange}>
              {amountProblem}
            </p>
          )}
        </div>
        {uncertain && (
          <p className="note">
            結果尚未確認；金額與理由暫時不能更改。先按「重新整理點數」核對分錄；需要重試時，原樣送出會沿用同一請求。
          </p>
        )}
      </ActionForm>
    </>
  );
}

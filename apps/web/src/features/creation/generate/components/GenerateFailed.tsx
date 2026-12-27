import { GenerateSkillRejectedAttemptsMaximum } from "@skillhub/api-client-ts/limits";
import type { CategorizedFindings } from "../../../../core/api/types";
import { Findings } from "../../../../shared/ui/Findings";

export function GenerateFailed({
  rejected,
  onRetry,
  retryProblem,
}: {
  rejected: CategorizedFindings;
  onRetry: () => void;
  retryProblem?: string;
}) {
  const reportedAttempts = "attempts" in rejected ? rejected.attempts : undefined;
  const attempts =
    typeof reportedAttempts === "number" &&
    Number.isSafeInteger(reportedAttempts) &&
    reportedAttempts >= 1 &&
    reportedAttempts <= GenerateSkillRejectedAttemptsMaximum
      ? reportedAttempts
      : undefined;
  return (
    <section role="alert">
      <h3>生成失敗：套件被擋下，沒有建立任何版本</h3>
      <p className="note">
        {attempts === undefined
          ? "生成嘗試次數尚未確認，無法判定是否曾自動重試。"
          : attempts === 1
            ? "這次生成嘗試了 1 次，沒有自動重試。"
            : `這次生成嘗試了 ${attempts} 次，仍未通過檢查。`}
        下面是上一次提交的檢查逐字回報的內容，沒有經過改寫。
      </p>
      <Findings findings={rejected} level={4} />
      {retryProblem && (
        <p id="generate-retry-blocked" role="status">
          {retryProblem}
        </p>
      )}
      <p>
        <button
          type="button"
          onClick={onRetry}
          disabled={Boolean(retryProblem)}
          aria-describedby={retryProblem ? "generate-retry-blocked" : undefined}
        >
          使用目前輸入重新生成
        </button>{" "}
        會使用目前的任務描述、流程圖與參考小工具；修改輸入後，需要重新生成才會有新的檢查結果。
      </p>
    </section>
  );
}

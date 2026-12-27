import type { useGenerateFailures } from "../../generate.service";
import { failureSentence } from "../../generate.model";
import { Timestamp } from "../../../../shared/ui/Timestamp";
import { ReadFailure } from "../../../../shared/ui/LoginRequired";
import { unauthenticated } from "../../../../shared/ui/LoginRequired.model";

const GENERATE_FAILURE_LIMIT = 20; // one-number: generateFailureLimit

export function GenerateHistory({ history }: { history: ReturnType<typeof useGenerateFailures> }) {
  if (unauthenticated(history.error)) return null;

  const failures = history.data?.failures ?? [];
  return (
    <section id="generate-history" tabIndex={-1} aria-label="生成失敗紀錄">
      {history.isError ? (
        <ReadFailure
          error={history.error}
          what="生成失敗紀錄"
          paused={history.fetchStatus === "paused"}
          retry={() => void history.refetch()}
          retrying={history.fetchStatus === "fetching"}
          focusTarget="generate-history"
        >
          <p className="note" role="status">
            過去的生成紀錄讀取失敗。這不代表之前沒有失敗，請重新讀取。
          </p>
        </ReadFailure>
      ) : history.fetchStatus !== "idle" ? (
        <p role="status">
          {history.fetchStatus === "paused"
            ? "等待連線以讀取生成失敗紀錄…"
            : "正在讀取生成失敗紀錄…"}
        </p>
      ) : failures.length === 0 ? (
        <p role="status">目前沒有生成失敗紀錄。</p>
      ) : (
        <details>
          <summary>最近沒有成功的生成（{failures.length} 次）</summary>
          <ul>
            {failures.map((f, index) => (
              <li key={index}>
                <Timestamp at={f.occurred_at} />
                {" — "}
                {failureSentence(f)}
              </li>
            ))}
          </ul>
          <p className="note">
            這些是沒有建立任何版本的那幾次，最多列最近 {GENERATE_FAILURE_LIMIT} 次。
            <strong>這裡沒有記下你當時輸入的任務描述</strong>
            ——那份文字跟著它產生的小工具走，刪掉小工具就跟著刪掉；這份紀錄保存得更久，
            兩邊各留一份等於一個沒有人做過的保存承諾。
          </p>
        </details>
      )}
    </section>
  );
}

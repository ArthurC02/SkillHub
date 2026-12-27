import { TERMINAL_RUN_STATUSES } from "../../trace.service";
import { Timestamp } from "../../../../shared/ui/Timestamp";
import type { TraceSummary } from "../../trace.service";
import { runStatusLabel } from "../../runs.model";
import { Tip } from "../../../../shared/ui/Tip";
import "./InFlight.css";

export function InFlight({ summary }: { summary: TraceSummary }) {
  if (TERMINAL_RUN_STATUSES.has(summary.status)) return null;

  const moved = summary.tool_calls.total + summary.skills_total + summary.errors_total;

  return (
    <div className="notice">
      <p role="status">
        <strong>進行中：{runStatusLabel(summary.status)}</strong>
        ——這次試跑會自己跑到結束，不需要你回來按任何東西。
      </p>
      <div className="note in-flight-explanation">
        可以關掉這一頁（平台在跑，不是你的瀏覽器）；回到這個網址就會看到當下的進度。
        <Tip anchor="為什麼可以關掉這一頁">
          這次試跑是資料庫裡佇列的一項工作，由平台的 Worker 執行；沙箱把過程中的事件直接送回平台的
          API。瀏覽器不在這兩條路徑上，分頁開著或關掉都不影響試跑本身或它的紀錄。
        </Tip>
      </div>
      <p className="note">
        <span role="status">目前已記錄 {moved} 件事（工具呼叫、小工具載入與錯誤合計）</span>
        {summary.last_event_at ? (
          <>
            ｜最後一件於 <Timestamp at={summary.last_event_at} relative />
          </>
        ) : (
          "｜尚無事件時間，暫時無法判斷近期進度。"
        )}
      </p>
    </div>
  );
}

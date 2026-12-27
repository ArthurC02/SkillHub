import type { PublicSearchResponse, SearchCorrection } from "../../../../core/api/types";
import { IntentInterpretation } from "./IntentInterpretation";
import { NoResultsPanel } from "./NoResultsPanel";
import { SearchResultsList } from "./SearchResultsList";
import { MAX_COMPARE } from "../../../skill";

export function SearchResultsSection({
  data,
  confirmed,
  selected,
  loggedIn,
  onCorrect,
  onContinuationTarget,
  onClearFilters,
  onToggle,
}: {
  data: PublicSearchResponse;
  confirmed: boolean;
  selected: string[];
  loggedIn: boolean;
  onCorrect: (correction: SearchCorrection) => void;
  onContinuationTarget: (element: HTMLElement | null) => void;
  onClearFilters: () => void;
  onToggle: (skillId: string) => void;
}) {
  const interpretation =
    data.interpretation?.status === "skipped" ? undefined : data.interpretation;
  return (
    <>
      <p
        ref={interpretation ? undefined : onContinuationTarget}
        tabIndex={interpretation ? undefined : -1}
      >
        查詢：<q>{data.query}</q>
      </p>

      {interpretation && (
        <IntentInterpretation
          key={`${data.query}:${JSON.stringify(data.interpretation)}`}
          interpretation={interpretation}
          onCorrect={onCorrect}
          onContinuationTarget={onContinuationTarget}
        />
      )}

      {data.degraded && (
        <p className="notice" role="status">
          目前只用關鍵字比對搜尋，跨語言與語意相近的結果會找不到，召回率明顯較低。
        </p>
      )}
      {data.partial_index && (
        <p className="notice" role="status">
          部分小工具尚未建立語意索引，只能靠關鍵字命中，沒有相似度可顯示，並排在最後。
        </p>
      )}
      {data.truncated && (
        <p className="notice" role="status">
          {data.degraded ? "符合的小工具" : "本次檢索候選"}共 {data.total} 個，這裡顯示{" "}
          {data.results.length} 個。
          {!data.degraded && "候選範圍有限，這不是全目錄的完整符合筆數。"}
          目前沒有翻頁；縮小任務描述或加上篩選條件會讓排序更貼近你要的。
        </p>
      )}

      {confirmed && data.filtered_out && (
        <div>
          <p>有符合這個任務的小工具，但全部被目前的篩選條件排除了。</p>
          <p>放寬或清除下方的篩選條件即可看到它們。</p>
          <button type="button" onClick={onClearFilters}>
            清除所有篩選
          </button>
        </div>
      )}

      {data.no_results && (
        <NoResultsPanel
          confirmed={confirmed}
          degraded={data.degraded}
          querySuggestion={data.query_suggestion}
          loggedIn={loggedIn}
        />
      )}

      {data.results.length > 0 && (
        <SearchResultsList
          query={data.query}
          results={data.results}
          selected={selected}
          atLimit={selected.length >= MAX_COMPARE}
          onToggle={onToggle}
        />
      )}
    </>
  );
}

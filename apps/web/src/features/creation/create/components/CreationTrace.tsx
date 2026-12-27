import { useRef, useState } from "react";
import { useCreationTrace } from "../../creation-trace.service";
import { creationStateLabel } from "../../creation.service";
import { TraceRecord } from "../../../../shared/ui/TraceRecord";
import { Timestamp } from "../../../../shared/ui/Timestamp";
import { Loading } from "../../../../shared/ui/Loading";
import { ReadFailure } from "../../../../shared/ui/LoginRequired";
import { ListFreshness } from "../../../../shared/ui/ListFreshness";

export function CreationTrace({ id, revision }: { id: string; revision: number }) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>步驟紀錄</summary>
      {open && <CreationTracePage id={id} revision={revision} />}
    </details>
  );
}

function CreationTracePage({ id, revision }: { id: string; revision: number }) {
  const [after, setAfter] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const read = useCreationTrace(id, revision, after);
  const page = read.error ? undefined : read.data;
  const paused = read.fetchStatus === "paused";
  return (
    <section aria-label="創作步驟紀錄">
      <h3 ref={heading} id="creation-trace-heading" tabIndex={-1}>
        創作步驟紀錄
      </h3>
      <p>按狀態更新保留的紀錄，並非每次模型呼叫；費用是目前費率的點數換算，扣點以帳本為準。</p>
      {read.isPending && <Loading what="創作步驟紀錄" paused={paused} />}
      <ReadFailure
        error={read.error}
        what="創作步驟紀錄"
        paused={paused}
        retry={() => void read.refetch()}
        retrying={read.isFetching}
        focusTarget="creation-trace-heading"
      />
      {page && (
        <>
          <p role="status">
            共 {page.total_events} 筆，目前顯示 {page.events.length} 筆
            {page.events.length > 0 &&
              `（第 ${page.events[0].revision}～${page.events.at(-1)?.revision} 次更新）`}
            。{page.has_more ? "後面還有紀錄。" : "已讀到這次取得範圍的末筆。"}
            {!page.history_complete && "歷史紀錄有缺口，無法還原所有更新。"}
            {page.details_missing > 0 && `其中 ${page.details_missing} 筆未保留步驟細節。`}
          </p>
          <ListFreshness
            inFlight={false}
            showWhenIdle
            updatedAt={read.dataUpdatedAt}
            fetching={read.isFetching}
            paused={paused}
            refetch={() => {
              heading.current?.focus();
              return read.refetch();
            }}
            subject="步驟紀錄"
          />
          <ol>
            {page.events.map((event) => (
              <TraceRecord key={event.revision} payload={event.details}>
                <code>#{event.revision}</code> <Timestamp at={event.occurred_at} /> ·{" "}
                <code>{event.event_type}</code> ·{" "}
                {event.state === null ? "當時狀態未知" : creationStateLabel(event.state)}
                {event.details
                  ? event.details.usage_unknown || event.details.known_cost_credits === null
                    ? " · 費用未確認"
                    : ""
                  : " · 未保留步驟細節"}
                {event.details?.model?.duration_ms === null && " · 耗時未記錄"}
              </TraceRecord>
            ))}
          </ol>
          {after > 0 && (
            <button
              type="button"
              onClick={() => {
                setAfter(0);
                heading.current?.focus();
              }}
            >
              回到最早紀錄
            </button>
          )}
          {page.has_more && (
            <button
              type="button"
              onClick={() => {
                setAfter(page.next_after);
                heading.current?.focus();
              }}
            >
              接續讀取步驟紀錄
            </button>
          )}
        </>
      )}
    </section>
  );
}

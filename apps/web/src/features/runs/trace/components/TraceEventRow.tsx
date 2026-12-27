import { Timestamp } from "../../../../shared/ui/Timestamp";
import type { TraceEventView } from "../../trace.service";
import { TraceRecord } from "../../../../shared/ui/TraceRecord";

export function TraceEventRow({ event }: { event: TraceEventView }) {
  return (
    <TraceRecord payload={event.payload}>
      <code>#{event.seq}</code> <Timestamp at={event.occurred_at} /> · {event.emitted_by} ·{" "}
      {event.type}
      {event.status ? ` · ${event.status}` : null}
      {event.late ? " · 遲到" : null}
      {(event.masked_fields?.length ?? 0) > 0
        ? ` · 已遮罩 ${event.masked_fields.length} 個欄位`
        : null}
    </TraceRecord>
  );
}

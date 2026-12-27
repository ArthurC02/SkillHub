import type {
  CreationTraceEventStateEnum,
  CreationTraceModelOutcomeEnum,
  CreationTraceModelRequestedToolEnum,
} from "@skillhub/api-client-ts";
import { contractEnum } from "../../core/api/contract-enum";
import type { CreationState } from "./creation.service";

const STATES = contractEnum<CreationTraceEventStateEnum>({
  queued: true,
  working: true,
  waiting_input: true,
  waiting_confirmation: true,
  draft_ready: true,
  candidate_ready: true,
  saved: true,
  cancelled: true,
  failed: true,
  needs_reupload: true,
});
const OUTCOMES = contractEnum<CreationTraceModelOutcomeEnum>({
  clarification: true,
  confirm_brief: true,
  confirm_diagram: true,
  confirm_diagram_description: true,
  confirm_diagram_interpretation: true,
  draft: true,
  tool_intent: true,
  failed: true,
  unusable: true,
});
const TOOLS = contractEnum<CreationTraceModelRequestedToolEnum>({
  "": true,
  search_catalog: true,
  search_knowledge: true,
  fetch_url: true,
  validate_draft: true,
  unsupported: true,
});

export interface CreationTraceDetails {
  schema_version: 1;
  steps: number;
  tool_calls: number;
  known_cost_credits: number | null;
  usage_unknown: boolean;
  model?: {
    outcome: CreationTraceModelOutcomeEnum;
    requested_tool: CreationTraceModelRequestedToolEnum;
    duration_ms: number | null;
    cost_credits: number | null;
  };
}
export interface CreationTraceEvent {
  revision: number;
  event_type: string;
  state: CreationState | null;
  occurred_at: string;
  details?: CreationTraceDetails;
}
export interface CreationTracePage {
  session_id: string;
  revision: number;
  state: CreationState;
  events: CreationTraceEvent[];
  total_events: number;
  details_missing: number;
  history_complete: boolean;
  next_after: number;
  has_more: boolean;
}

type Check = (value: unknown) => boolean;
const count: Check = (v) => Number.isSafeInteger(v) && Number(v) >= 0;
const flag: Check = (v) => typeof v === "boolean";
const cost: Check = (v) => v === null || count(v);
const text: Check = (v) => typeof v === "string" && v.length > 0;
const member =
  (values: readonly string[]): Check =>
  (v) =>
    typeof v === "string" && values.includes(v);

function fields(value: unknown, checks: Record<string, Check>): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).every((key) => Object.hasOwn(checks, key)) &&
    Object.entries(checks).every(([key, check]) => check((value as Record<string, unknown>)[key]))
  );
}
const details: Check = (value) =>
  value === undefined ||
  fields(value, {
    schema_version: (v) => v === 1,
    steps: count,
    tool_calls: count,
    known_cost_credits: cost,
    usage_unknown: flag,
    model: (v) =>
      v === undefined ||
      fields(v, {
        outcome: member(OUTCOMES),
        requested_tool: member(TOOLS),
        duration_ms: (v) => v === null || count(v),
        cost_credits: cost,
      }),
  });
const event: Check = (value) =>
  fields(value, {
    revision: (v) => count(v) && Number(v) > 0,
    event_type: text,
    state: (v) => v === null || member(STATES)(v),
    occurred_at: (v) => typeof v === "string" && Number.isFinite(Date.parse(v)),
    details,
  });

export function readCreationTrace(
  value: unknown,
  id: string,
  after: number,
  revision: number,
): CreationTracePage {
  if (
    !fields(value, {
      session_id: (v) => typeof v === "string" && v.toLowerCase() === id.toLowerCase(),
      revision: (v) => count(v) && Number(v) >= revision && Number(v) > 0,
      state: member(STATES),
      events: (v) => Array.isArray(v) && v.length <= 100 && v.every(event),
      total_events: count,
      details_missing: count,
      history_complete: flag,
      next_after: count,
      has_more: flag,
    })
  )
    throw new Error("創作步驟紀錄的回應不完整，請重新讀取。");
  const page = value as unknown as CreationTracePage;
  const ordered = page.events.every(
    (e, index) =>
      e.revision > (page.events[index - 1]?.revision ?? after) && e.revision <= page.revision,
  );
  if (
    !ordered ||
    page.next_after !== (page.events.at(-1)?.revision ?? after) ||
    page.details_missing > page.total_events ||
    page.total_events < page.events.length ||
    page.total_events > page.revision ||
    (page.history_complete && page.total_events !== page.revision) ||
    (page.has_more && (page.events.length !== 100 || page.next_after >= page.revision))
  )
    throw new Error("創作步驟紀錄的範圍無法確認，請重新讀取。");
  return page;
}

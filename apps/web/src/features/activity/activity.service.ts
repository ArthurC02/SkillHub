import { useInfiniteQuery } from "@tanstack/react-query";
import { apiFetch, ApiError } from "../../core/api/client";
import { queryKeys } from "../../core/api/queryKeys";
import type { Labelled } from "../../core/api/types";

const ACTIVITY_SOURCES = ["run", "evaluation", "creation", "packaging", "publishing"] as const;
export type ActivitySource = (typeof ACTIVITY_SOURCES)[number];
export type ActivityClassification = "needs_attention" | "in_progress" | "recent" | "neutral";

export type ActivityContinuation =
  | { kind: "run"; run_id: string }
  | { kind: "creation_session"; session_id: string }
  | { kind: "packaging_artifact"; artifact_id: string }
  | { kind: "skill_publication"; publisher: string; publication_name: string };

export interface ActivityItem {
  kind: string;
  source_id: string;
  summary: string;
  classification: ActivityClassification;
  status: Labelled;
  activity_at: string;
  context?: {
    skill_id?: string;
    skill_name?: string;
    skill_version_id?: string;
    test_case_id?: string;
    artifact_name?: string;
    publisher?: string;
    publication_name?: string;
  };
  continuation: ActivityContinuation | { kind: string };
}

export interface ActivityPage {
  complete: true;
  sources: ActivitySource[];
  items: ActivityItem[];
  next_cursor?: string;
}

export interface ActivityUnavailable {
  complete: false;
  unavailable_sources: ActivitySource[];
  error: string;
}

export function activityUnavailable(error: unknown): ActivityUnavailable | undefined {
  if (!(error instanceof ApiError) || error.status !== 503) return undefined;
  const body = error.body;
  if (typeof body !== "object" || body === null) return undefined;
  const value = body as Partial<ActivityUnavailable>;
  if (
    value.complete !== false ||
    !Array.isArray(value.unavailable_sources) ||
    value.unavailable_sources.length === 0 ||
    !value.unavailable_sources.every(isActivitySource) ||
    new Set(value.unavailable_sources).size !== value.unavailable_sources.length ||
    typeof value.error !== "string"
  )
    return undefined;
  return value as ActivityUnavailable;
}

function isActivitySource(value: unknown): value is ActivitySource {
  return typeof value === "string" && ACTIVITY_SOURCES.includes(value as ActivitySource);
}

export async function listActivity(cursor = ""): Promise<ActivityPage> {
  const query = new URLSearchParams({ limit: "50" });
  if (cursor) query.set("cursor", cursor);
  const result = await apiFetch<unknown>(`/me/activity?${query}`);
  if (!isActivityPage(result, cursor)) throw new Error("Invalid activity response");
  return result;
}

function isActivityPage(value: unknown, cursor: string): value is ActivityPage {
  if (!isRecord(value)) return false;
  const page = value as Partial<ActivityPage>;
  return (
    page.complete === true &&
    Array.isArray(page.sources) &&
    page.sources.length === ACTIVITY_SOURCES.length &&
    page.sources.every(isActivitySource) &&
    new Set(page.sources).size === ACTIVITY_SOURCES.length &&
    Array.isArray(page.items) &&
    page.items.every(isActivityItem) &&
    new Set(page.items.map((item) => `${item.kind}:${item.source_id}`)).size ===
      page.items.length &&
    (page.next_cursor === undefined ||
      (typeof page.next_cursor === "string" &&
        page.next_cursor.trim() !== "" &&
        page.next_cursor !== cursor))
  );
}

function isActivityItem(value: unknown): value is ActivityItem {
  if (!isRecord(value)) return false;
  const item = value as Partial<ActivityItem>;
  return (
    typeof item.kind === "string" &&
    typeof item.source_id === "string" &&
    typeof item.summary === "string" &&
    ["needs_attention", "in_progress", "recent", "neutral"].includes(item.classification ?? "") &&
    isActivityStatus(item.status) &&
    typeof item.activity_at === "string" &&
    Number.isFinite(Date.parse(item.activity_at)) &&
    (item.context === undefined || isActivityContext(item.context)) &&
    isRecord(item.continuation) &&
    typeof item.continuation.kind === "string" &&
    (!["run", "creation_session", "packaging_artifact", "skill_publication"].includes(item.kind) ||
      (isActivityContinuation(item.continuation) && item.continuation.kind === item.kind))
  );
}

function isActivityStatus(value: unknown): value is Labelled {
  return (
    isRecord(value) && ["value", "label", "note"].every((key) => typeof value[key] === "string")
  );
}

function isActivityContext(value: unknown): boolean {
  return (
    isRecord(value) &&
    ["skill_id", "skill_version_id", "test_case_id"].every(
      (key) => value[key] === undefined || isActivityUUID(value[key]),
    ) &&
    ["skill_name", "artifact_name", "publisher", "publication_name"].every(
      (key) => value[key] === undefined || typeof value[key] === "string",
    )
  );
}

export function isActivityContinuation(value: unknown): value is ActivityContinuation {
  if (!isRecord(value)) return false;
  switch (value.kind) {
    case "run":
      return isActivityUUID(value.run_id);
    case "creation_session":
      return isActivityUUID(value.session_id);
    case "packaging_artifact":
      return isActivityUUID(value.artifact_id);
    case "skill_publication":
      return (
        typeof value.publisher === "string" &&
        value.publisher.trim() !== "" &&
        typeof value.publication_name === "string" &&
        value.publication_name.trim() !== ""
      );
    default:
      return false;
  }
}

function isActivityUUID(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function useActivity() {
  return useInfiniteQuery({
    queryKey: queryKeys.activity,
    initialPageParam: "",
    queryFn: ({ pageParam }) => listActivity(pageParam),
    getNextPageParam: (page) => page.next_cursor,
  });
}

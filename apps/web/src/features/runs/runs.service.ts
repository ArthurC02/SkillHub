import type { Labelled } from "../../core/api/types";
import { RUN_STATUSES, TERMINAL_RUN_STATUSES, type RunStatus } from "./trace.service";
import { useEffect } from "react";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type UseQueryResult,
} from "@tanstack/react-query";
import { apiFetch, isWriteResultUnknown } from "../../core/api/client";
export { isWriteResultUnknown as isContinuationResultUnknown } from "../../core/api/client";
import { queryKeys } from "../../core/api/queryKeys";

export type ContinuationRoom = { answered: boolean; rounds_left: number };

export type Run = {
  run_id: string;
  status: RunStatus;
  skill_withheld?: boolean;
  status_reason?: string;
  skill_id: string;
  skill_version_id: string;
  test_case_snapshot_id: string;
  test_case_id?: string;
  provider: string;
  failure_class?: Labelled;
  cleanup_status: Labelled;
  cancel_requested_at?: string;
  created_at: string;
  started_at?: string;
  finished_at?: string;
  transitions?: Array<{
    from_status?: string;
    to_status: string;
    reason?: string;
    occurred_at: string;
  }>;
  attempts?: Array<{
    run_attempt_id: string;
    attempt_number: number;
    provider: string;
    provider_run_id?: string;
    error_class?: string;
    error_message?: string;
    started_at?: string;
    finished_at?: string;
  }>;
  continuation?: ContinuationRoom;
};

function isUuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  );
}

function isContinuationRoom(value: unknown): value is ContinuationRoom {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const room = value as Partial<ContinuationRoom>;
  return (
    typeof room.answered === "boolean" &&
    typeof room.rounds_left === "number" &&
    Number.isSafeInteger(room.rounds_left) &&
    room.rounds_left >= 0
  );
}

export function useRunDetailFollowsTrace(
  run: UseQueryResult<Run>,
  traceStatus: string | undefined,
) {
  const detailStatus = run.data?.status;
  const { refetch } = run;
  useEffect(() => {
    if (!traceStatus || !detailStatus || detailStatus === traceStatus) return;
    if (TERMINAL_RUN_STATUSES.has(traceStatus)) void refetch();
  }, [traceStatus, detailStatus, refetch]);
}

function isRunTimestamp(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function isRunTransition(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const transition = value as Partial<NonNullable<Run["transitions"]>[number]>;
  return (
    typeof transition.to_status === "string" &&
    isRunTimestamp(transition.occurred_at) &&
    [transition.from_status, transition.reason].every(
      (field) => field === undefined || typeof field === "string",
    )
  );
}

function isRunAttempt(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const attempt = value as Partial<NonNullable<Run["attempts"]>[number]>;
  return (
    isUuid(attempt.run_attempt_id) &&
    Number.isSafeInteger(attempt.attempt_number) &&
    typeof attempt.provider === "string" &&
    [attempt.provider_run_id, attempt.error_class, attempt.error_message].every(
      (field) => field === undefined || typeof field === "string",
    ) &&
    [attempt.started_at, attempt.finished_at].every(
      (field) => field === undefined || isRunTimestamp(field),
    )
  );
}

function hasRunMetadata(run: Partial<Run>): boolean {
  return (
    typeof run.status === "string" &&
    RUN_STATUSES.includes(run.status) &&
    typeof run.provider === "string" &&
    isRunTimestamp(run.created_at) &&
    (run.skill_withheld === undefined || typeof run.skill_withheld === "boolean") &&
    (run.status_reason === undefined || typeof run.status_reason === "string") &&
    [run.cancel_requested_at, run.started_at, run.finished_at].every(
      (field) => field === undefined || isRunTimestamp(field),
    ) &&
    (run.transitions === undefined ||
      (Array.isArray(run.transitions) && run.transitions.every(isRunTransition))) &&
    (run.attempts === undefined ||
      (Array.isArray(run.attempts) && run.attempts.every(isRunAttempt)))
  );
}

function isRunDetail(value: unknown): value is Run {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const run = value as Partial<Run>;
  return (
    hasRunMetadata(run) &&
    isUuid(run.run_id) &&
    [run.skill_id, run.skill_version_id, run.test_case_snapshot_id].every(isUuid) &&
    (run.test_case_id === undefined || isUuid(run.test_case_id)) &&
    isRunLabel(run.cleanup_status) &&
    (run.failure_class === undefined || isRunLabel(run.failure_class)) &&
    (run.continuation === undefined || isContinuationRoom(run.continuation))
  );
}

export function useRun(runId: string) {
  return useQuery({
    queryKey: queryKeys.runs.detail(runId),
    queryFn: async () => {
      const run = await apiFetch<unknown>(`/runs/${runId}`);
      if (!isRunDetail(run) || run.run_id.toLowerCase() !== runId.toLowerCase())
        throw new Error("Invalid Run response");
      return run;
    },
    enabled: runId.length > 0,
  });
}

export async function cancelRun(runId: string) {
  const result = await apiFetch<{ run_id: string; note?: string }>(`/runs/${runId}/cancel`, {
    method: "POST",
  });
  if (
    !result ||
    typeof result.run_id !== "string" ||
    result.run_id.toLowerCase() !== runId.toLowerCase() ||
    (result.note !== undefined && typeof result.note !== "string")
  )
    throw new Error("Invalid cancellation response");
  return result;
}

export function useCancelRun(runId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => cancelRun(runId),
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.trace.run(runId) }),
        client.invalidateQueries({ queryKey: queryKeys.runs.detail(runId) }),
      ]),
  });
}

export async function continueRun(runId: string, answers: string[]) {
  const next = await apiFetch<unknown>(`/runs/${runId}/continuations`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ answers }),
  });
  if (
    !next ||
    typeof next !== "object" ||
    !("run_id" in next) ||
    !isUuid(next.run_id) ||
    next.run_id.toLowerCase() === runId.toLowerCase()
  )
    throw new Error("Invalid continuation Run response");
  return { run_id: next.run_id };
}

export function useContinueRun(runId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (answers: string[]) => continueRun(runId, answers),
    onSettled: (_result, error) => {
      void client.invalidateQueries({ queryKey: queryKeys.trace.run(runId) });
      void client.invalidateQueries({ queryKey: queryKeys.runs.detail(runId) });
      if (!error || isWriteResultUnknown(error)) {
        void client.invalidateQueries({ queryKey: queryKeys.runs.lists });
        void client.invalidateQueries({ queryKey: queryKeys.activity });
        void client.invalidateQueries({ queryKey: queryKeys.credits });
      }
    },
  });
}

export type RunListItem = {
  run_id: string;
  status: string;
  evaluation: Labelled;
  status_reason?: string;
  skill_id: string;
  skill_name: string;
  skill_version_id: string;
  test_case_id?: string;
  provider: string;
  failure_class?: Labelled;
  cleanup_status: Labelled;
  created_at: string;
  started_at?: string;
  finished_at?: string;
};

function isRunLabel(value: unknown): value is Labelled {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const label = value as Partial<Labelled>;
  return (
    typeof label.value === "string" &&
    typeof label.label === "string" &&
    typeof label.note === "string"
  );
}

function isRunListItem(value: unknown): value is RunListItem {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const run = value as Partial<RunListItem>;
  return (
    typeof run.run_id === "string" &&
    typeof run.status === "string" &&
    typeof run.skill_id === "string" &&
    typeof run.skill_name === "string" &&
    typeof run.skill_version_id === "string" &&
    typeof run.provider === "string" &&
    typeof run.created_at === "string" &&
    isRunLabel(run.evaluation) &&
    isRunLabel(run.cleanup_status) &&
    (run.failure_class === undefined || isRunLabel(run.failure_class)) &&
    [run.status_reason, run.test_case_id, run.started_at, run.finished_at].every(
      (field) => field === undefined || typeof field === "string",
    )
  );
}

type RunListPage = { runs: RunListItem[]; nextOffset: number | undefined };

function uniqueRunPages(data: InfiniteData<RunListPage, number>) {
  const locations = new Map<string, { page: number; row: number; runId: string }>();
  const pages = data.pages.map((item): RunListPage => ({ ...item, runs: [] }));
  data.pages.forEach((item, pageIndex) => {
    item.runs.forEach((run) => {
      const identity = run.run_id.toLowerCase();
      const previous = locations.get(identity);
      if (previous) {
        pages[previous.page].runs[previous.row] = { ...run, run_id: previous.runId };
      } else {
        locations.set(identity, {
          page: pageIndex,
          row: pages[pageIndex].runs.length,
          runId: run.run_id,
        });
        pages[pageIndex].runs.push(run);
      }
    });
  });
  return { ...data, pages };
}

export function useRuns({
  testCaseId,
  skillVersionId,
  enabled = true,
}: {
  testCaseId?: string;
  skillVersionId?: string;
  enabled?: boolean;
} = {}) {
  return useInfiniteQuery({
    queryKey: queryKeys.runs.list(testCaseId, skillVersionId),
    initialPageParam: 0,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: "51", offset: String(pageParam) });
      if (testCaseId) params.set("test_case_id", testCaseId);
      if (skillVersionId) params.set("skill_version_id", skillVersionId);
      return apiFetch<unknown>(`/runs?${params}`).then((page) => {
        if (
          !page ||
          typeof page !== "object" ||
          Array.isArray(page) ||
          !("runs" in page) ||
          !Array.isArray(page.runs) ||
          !page.runs.every(isRunListItem)
        )
          throw new Error("Invalid Run list response");
        return {
          runs: page.runs.slice(0, 50),
          nextOffset: page.runs.length > 50 ? pageParam + 50 : undefined,
        };
      });
    },
    getNextPageParam: (last) => last.nextOffset,
    select: uniqueRunPages,
    enabled,
  });
}

export type RunArtifact = {
  artifact_id: string;
  file_name: string;
  content_type: string;
  size_bytes: number;
  content_hash: string;
  created_at: string;
  expires_at?: string;
  purged: boolean;
};

export type RunArtifacts = { artifacts: RunArtifact[]; truncated: boolean };

export function useRunArtifacts(runId: string) {
  return useQuery({
    queryKey: queryKeys.runs.artifacts(runId),
    queryFn: () => apiFetch<RunArtifacts>(`/runs/${runId}/artifacts`),
    enabled: runId.length > 0,
  });
}

export function deleteRunArtifact(runId: string, artifactId: string) {
  return apiFetch<void>(`/runs/${runId}/artifacts/${artifactId}`, { method: "DELETE" });
}

export function useDeleteRunArtifact(runId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (artifactId: string) => deleteRunArtifact(runId, artifactId),
    onSettled: (_result, error) => {
      if (!error || isWriteResultUnknown(error)) {
        return client.invalidateQueries({ queryKey: queryKeys.runs.artifacts(runId) });
      }
    },
  });
}

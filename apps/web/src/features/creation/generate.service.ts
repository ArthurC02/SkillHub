import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  GenerateSkillResultAttemptsMaximum,
  GenerationFailureAttemptsMaximum,
} from "@skillhub/api-client-ts/limits";
import { apiFetch, isWriteResultUnknown } from "../../core/api/client";
import { useMe } from "../../core/session/me.service";
import { queryKeys } from "../../core/api/queryKeys";
import { isUploadResult } from "./import.service";
import { FAILURE_SENTENCE } from "./generate.model";
import type {
  GenerateAllowance,
  GenerateSkillRequest,
  GenerateSkillResult,
  GenerationFailure,
} from "../../core/api/types";

export function generateSkill(request: GenerateSkillRequest) {
  const body: GenerateSkillRequest = {};
  if (request.task_description) body.task_description = request.task_description;
  if (request.diagram) body.diagram = request.diagram;
  if (request.reference_skill_ids?.length) body.reference_skill_ids = request.reference_skill_ids;
  return apiFetch<unknown>("/skills/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).then((value): GenerateSkillResult => {
    const result = value as GenerateSkillResult;
    if (
      !isUploadResult(value) ||
      !Number.isSafeInteger(result.attempts) ||
      result.attempts < 1 ||
      result.attempts > GenerateSkillResultAttemptsMaximum ||
      typeof result.generator_model !== "string" ||
      typeof result.generator_prompt_version !== "string"
    )
      throw new Error("Invalid generate response");
    return result;
  });
}

export function useGenerateSkill() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: generateSkill,
    onSettled: (_result, error) =>
      Promise.all([
        ...(!error || isWriteResultUnknown(error)
          ? [client.invalidateQueries({ queryKey: queryKeys.skills.own })]
          : []),
        client.invalidateQueries({ queryKey: queryKeys.generate.failures }),
        client.invalidateQueries({ queryKey: queryKeys.generate.allowance }),
      ]),
  });
}

export function useGenerateEntryPoint(): boolean {
  const me = useMe();
  return me.data?.features?.generate_skill === true;
}

export function useGenerateFailures() {
  return useQuery({
    queryKey: queryKeys.generate.failures,
    queryFn: getGenerateFailures,
  });
}

export async function getGenerateFailures(): Promise<{ failures: GenerationFailure[] }> {
  const value = await apiFetch<unknown>("/skills/generate/failures");
  if (
    !value ||
    typeof value !== "object" ||
    !("failures" in value) ||
    !Array.isArray(value.failures)
  )
    throw new Error("Invalid generate failure history");
  return { failures: value.failures.map(readGenerateFailure) };
}

function readGenerateFailure(value: unknown): GenerationFailure {
  const failure = value as GenerationFailure;
  if (
    !failure ||
    typeof failure !== "object" ||
    typeof failure.occurred_at !== "string" ||
    !Number.isFinite(Date.parse(failure.occurred_at))
  )
    throw new Error("Invalid generate failure history");
  if (
    typeof failure.failure !== "string" ||
    !Object.hasOwn(FAILURE_SENTENCE, failure.failure) ||
    !Number.isSafeInteger(failure.attempts) ||
    failure.attempts < 0 ||
    failure.attempts > GenerationFailureAttemptsMaximum ||
    (failure.codes !== undefined &&
      (!Array.isArray(failure.codes) ||
        !failure.codes.every((code) => typeof code === "string"))) ||
    [failure.truncated, failure.collision].some(
      (flag) => flag !== undefined && typeof flag !== "boolean",
    )
  )
    return { occurred_at: failure.occurred_at, failure: "", attempts: 0 };
  return failure;
}

function isGenerateAllowance(value: unknown): value is GenerateAllowance {
  const counts = (record: unknown, keys: string[]) =>
    typeof record === "object" &&
    record !== null &&
    keys.every((key) => Number.isSafeInteger((record as Record<string, unknown>)[key]));
  const allowance = value as GenerateAllowance;
  return (
    counts(value, ["remaining_today", "remaining_window"]) &&
    allowance.remaining_today >= 0 &&
    allowance.remaining_window >= 0 &&
    typeof allowance.window_resets_at === "string" &&
    Number.isFinite(Date.parse(allowance.window_resets_at)) &&
    counts(allowance.limits, ["daily", "window", "window_days"])
  );
}

export function useGenerateAllowance() {
  return useQuery({
    queryKey: queryKeys.generate.allowance,
    queryFn: getGenerateAllowance,
  });
}

export async function getGenerateAllowance() {
  const result = await apiFetch<unknown>("/skills/generate/allowance");
  if (!isGenerateAllowance(result)) throw new Error("Invalid generate allowance response");
  return result;
}

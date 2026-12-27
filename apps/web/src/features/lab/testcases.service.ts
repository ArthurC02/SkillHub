import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, isWriteResultUnknown } from "../../core/api/client";
import type { Dataset } from "./lab.service";
import { queryKeys } from "../../core/api/queryKeys";
import type { CheckNode } from "../evaluation";
import { readTestCase } from "./test-case-response.model";

export type AcceptanceCriterion = {
  id: string;
  text: string;
  source: "user" | "suggested";
  confirmed_at: string | null;
  check?: CheckNode;
};

export type RubricItem = {
  id: string;
  text: string;
  weight?: number;
  evidence_required: boolean;
};

export type Rubric = { version: string; items: RubricItem[] };

export type TestCase = {
  test_case_id: string;
  skill_id: string;
  name: string;
  user_prompt: string;
  acceptance_criteria: AcceptanceCriterion[];
  rubric?: Rubric;
  simulated_user_facts: string[];
  created_at: string;
  updated_at: string;
};

export type TestCaseListItem = Pick<TestCase, "test_case_id" | "name" | "updated_at"> & {
  skill_name: string;
  criteria_confirmed: number;
  criteria_total: number;
  has_rubric: boolean;
};

export async function getTestCases(skillId?: string, offset = 0) {
  const params = new URLSearchParams({ limit: "51", offset: String(offset) });
  if (skillId) params.set("skill_id", skillId);
  const result = await apiFetch<unknown>(`/test-cases?${params}`);
  if (!result || typeof result !== "object" || Array.isArray(result))
    throw new Error("Invalid test case list response");
  const response = result as { test_cases?: unknown };
  if (
    !Array.isArray(response.test_cases) ||
    response.test_cases.length > 51 ||
    !response.test_cases.every(isListedTestCase)
  )
    throw new Error("Invalid test case list response");
  return result as { test_cases: TestCaseListItem[] };
}

function isListedTestCase(value: unknown): value is TestCaseListItem {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as Partial<TestCaseListItem>;
  return (
    typeof row.test_case_id === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(row.test_case_id) &&
    [row.name, row.skill_name].every((field) => typeof field === "string") &&
    typeof row.updated_at === "string" &&
    Number.isFinite(Date.parse(row.updated_at)) &&
    typeof row.criteria_confirmed === "number" &&
    Number.isSafeInteger(row.criteria_confirmed) &&
    row.criteria_confirmed >= 0 &&
    typeof row.criteria_total === "number" &&
    Number.isSafeInteger(row.criteria_total) &&
    row.criteria_total >= row.criteria_confirmed &&
    typeof row.has_rubric === "boolean"
  );
}

export function useTestCases(skillId?: string) {
  return useInfiniteQuery({
    queryKey: queryKeys.testCases.list(skillId),
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      getTestCases(skillId, pageParam).then((page) => ({
        test_cases: page.test_cases.slice(0, 50),
        nextOffset: page.test_cases.length > 50 ? pageParam + 50 : undefined,
      })),
    getNextPageParam: (last) => last.nextOffset,
  });
}

export function useTestCase(testCaseId: string) {
  return useQuery({
    queryKey: queryKeys.testCases.detail(testCaseId),
    queryFn: async () =>
      readTestCase(await apiFetch<unknown>(`/test-cases/${testCaseId}`), testCaseId),
    enabled: testCaseId.length > 0,
  });
}

export async function createTestCase(skillId: string, name: string, userPrompt: string) {
  const result = await apiFetch<TestCase>("/test-cases", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ skill_id: skillId, name, user_prompt: userPrompt }),
  });
  if (
    typeof result?.test_case_id !== "string" ||
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(result.test_case_id) ||
    typeof result.skill_id !== "string" ||
    result.skill_id.toLowerCase() !== skillId.toLowerCase()
  )
    throw new Error("Invalid test case creation response");
  return {
    ...result,
    test_case_id: result.test_case_id.toLowerCase(),
    skill_id: result.skill_id.toLowerCase(),
  };
}

export function useCreateTestCase() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ skillId, name, prompt }: { skillId: string; name: string; prompt: string }) =>
      createTestCase(skillId, name, prompt),
    onSettled: (_, error) => {
      if (!error || isWriteResultUnknown(error)) {
        void client.invalidateQueries({ queryKey: queryKeys.testCases.all });
      }
    },
  });
}

export type TestCasePatch = {
  name?: string;
  user_prompt?: string;
  rubric?: Rubric | null;
  simulated_user_facts?: string[];
};

export function updateTestCase(testCaseId: string, patch: TestCasePatch) {
  return apiFetch<TestCase>(`/test-cases/${testCaseId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
}

export function useUpdateTestCase(testCaseId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (patch: TestCasePatch) => updateTestCase(testCaseId, patch),
    onSuccess: () => client.invalidateQueries({ queryKey: queryKeys.testCases.all }),
    onError: (error) => {
      if (isWriteResultUnknown(error))
        void client.invalidateQueries({ queryKey: queryKeys.testCases.all });
    },
  });
}

export type NewCriterion = { text: string; source?: "user" | "suggested"; check?: CheckNode };

export function addCriterion(testCaseId: string, criterion: NewCriterion) {
  return apiFetch<TestCase>(`/test-cases/${testCaseId}/criteria`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ source: "user", ...criterion }),
  });
}

export function useAddCriterion(testCaseId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (criterion: NewCriterion) => addCriterion(testCaseId, criterion),
    onSettled: (_, error) => {
      if (!error || isWriteResultUnknown(error)) {
        void client.invalidateQueries({ queryKey: queryKeys.testCases.all });
      }
    },
  });
}

export function updateCriterion(
  testCaseId: string,
  criterionId: string,
  patch: { text?: string; confirmed?: boolean },
) {
  return apiFetch<TestCase>(`/test-cases/${testCaseId}/criteria/${criterionId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
}

export function deleteCriterion(testCaseId: string, criterionId: string) {
  return apiFetch<TestCase>(`/test-cases/${testCaseId}/criteria/${criterionId}`, {
    method: "DELETE",
  });
}

export type CriterionAction =
  { kind: "save"; text: string } | { kind: "confirm" } | { kind: "unconfirm" } | { kind: "delete" };

export function useCriterionAction(testCaseId: string, criterionId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (action: CriterionAction) => {
      if (action.kind === "delete") return deleteCriterion(testCaseId, criterionId);
      if (action.kind === "save") {
        return updateCriterion(testCaseId, criterionId, { text: action.text });
      }
      return updateCriterion(testCaseId, criterionId, { confirmed: action.kind === "confirm" });
    },
    onSuccess: () => client.invalidateQueries({ queryKey: queryKeys.testCases.all }),
    onError: (error) => {
      if (isWriteResultUnknown(error))
        void client.invalidateQueries({ queryKey: queryKeys.testCases.all });
    },
  });
}

export function suggestCriteria(testCaseId: string) {
  return apiFetch<{ suggestions: { text: string }[] }>(
    `/test-cases/${testCaseId}/criteria/suggest`,
    { method: "POST" },
  );
}

export function useSuggestCriteria(testCaseId: string) {
  return useMutation({ mutationFn: () => suggestCriteria(testCaseId) });
}

export async function deleteTestCase(testCaseId: string) {
  const result = await apiFetch<unknown>(`/test-cases/${testCaseId}`, { method: "DELETE" });
  if (!result || typeof result !== "object" || Array.isArray(result))
    throw new Error("Invalid test case deletion response");
  const response = result as { deleted?: unknown; datasets_deleted?: unknown; note?: unknown };
  if (
    response.deleted !== true ||
    typeof response.datasets_deleted !== "number" ||
    !Number.isSafeInteger(response.datasets_deleted) ||
    response.datasets_deleted < 0 ||
    typeof response.note !== "string"
  )
    throw new Error("Invalid test case deletion response");
  return response as { deleted: true; datasets_deleted: number; note: string };
}

export function useDeleteTestCase(testCaseId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => deleteTestCase(testCaseId),
    onSettled: (_, error) => {
      if (!error || isWriteResultUnknown(error)) {
        const reads = [client.invalidateQueries({ queryKey: queryKeys.testCases.lists })];
        if (error)
          reads.push(
            client.invalidateQueries({
              queryKey: queryKeys.testCases.detail(testCaseId),
              exact: true,
            }),
          );
        return Promise.all(reads);
      }
    },
  });
}

export async function getTestCaseDatasets(testCaseId: string) {
  const result = await apiFetch<unknown>(`/test-cases/${testCaseId}/datasets`);
  if (!result || typeof result !== "object" || Array.isArray(result))
    throw new Error("Invalid dataset list response");
  const response = result as { datasets?: unknown; total_bytes?: unknown };
  if (
    !Array.isArray(response.datasets) ||
    !response.datasets.every(isListedDataset) ||
    !Number.isSafeInteger(response.total_bytes) ||
    (response.total_bytes as number) < 0 ||
    response.datasets.reduce((sum, dataset) => sum + dataset.size_bytes, 0) !== response.total_bytes
  )
    throw new Error("Invalid dataset list response");
  return result as { datasets: Dataset[]; total_bytes: number };
}

function isListedDataset(value: unknown): value is Dataset {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const dataset = value as Partial<Dataset>;
  return (
    typeof dataset.dataset_id === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(dataset.dataset_id) &&
    [dataset.file_name, dataset.content_type, dataset.content_hash].every(
      (field) => typeof field === "string",
    ) &&
    typeof dataset.expires_at === "string" &&
    Number.isFinite(Date.parse(dataset.expires_at)) &&
    typeof dataset.size_bytes === "number" &&
    Number.isSafeInteger(dataset.size_bytes) &&
    dataset.size_bytes >= 0
  );
}

export function useTestCaseDatasets(testCaseId: string) {
  return useQuery({
    queryKey: queryKeys.testCases.datasets(testCaseId),
    queryFn: () => getTestCaseDatasets(testCaseId),
    enabled: testCaseId.length > 0,
  });
}

export async function deleteDataset(testCaseId: string, datasetId: string) {
  const result = await apiFetch<unknown>(`/test-cases/${testCaseId}/datasets/${datasetId}`, {
    method: "DELETE",
  });
  if (!result || typeof result !== "object" || Array.isArray(result))
    throw new Error("Invalid dataset deletion response");
  const response = result as { deleted?: unknown; dataset_id?: unknown; note?: unknown };
  if (
    response.deleted !== true ||
    typeof response.dataset_id !== "string" ||
    response.dataset_id.toLowerCase() !== datasetId.toLowerCase() ||
    typeof response.note !== "string"
  )
    throw new Error("Invalid dataset deletion response");
  return response as { deleted: true; dataset_id: string; note: string };
}

export function useDeleteDataset(testCaseId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (datasetId: string) => deleteDataset(testCaseId, datasetId),
    onSettled: (_, error) => {
      if (!error || isWriteResultUnknown(error)) {
        return client.invalidateQueries({ queryKey: queryKeys.testCases.datasets(testCaseId) });
      }
    },
  });
}

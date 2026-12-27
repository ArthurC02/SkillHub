import type { AcceptanceCriterion, Rubric, RubricItem, TestCase } from "./testcases.service";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
}

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function isCheck(value: unknown): boolean {
  const pending = [value];
  while (pending.length > 0) {
    const node = pending.pop();
    if (!isRecord(node) || typeof node.kind !== "string" || node.kind.length === 0) return false;
    if (node.values !== undefined && !isStringArray(node.values)) return false;
    if (
      node.at_least !== undefined &&
      (!Number.isSafeInteger(node.at_least) || (node.at_least as number) < 0)
    )
      return false;
    if (node.children !== undefined) {
      if (!Array.isArray(node.children)) return false;
      for (const child of node.children) pending.push(child);
    }
  }
  return true;
}

function isCriterion(value: unknown): value is AcceptanceCriterion {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === "string" &&
    typeof value.text === "string" &&
    (value.source === "user" || value.source === "suggested") &&
    (value.confirmed_at === null || isTimestamp(value.confirmed_at)) &&
    (value.check === undefined || isCheck(value.check))
  );
}

function isCriteria(value: unknown): value is AcceptanceCriterion[] {
  return (
    Array.isArray(value) &&
    value.every(isCriterion) &&
    new Set(value.map((criterion) => criterion.id)).size === value.length
  );
}

function isRubricItem(value: unknown): value is RubricItem {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.text === "string" &&
    typeof value.evidence_required === "boolean" &&
    (value.weight === undefined ||
      (typeof value.weight === "number" && Number.isFinite(value.weight)))
  );
}

function isRubric(value: unknown): value is Rubric {
  return (
    isRecord(value) &&
    typeof value.version === "string" &&
    Array.isArray(value.items) &&
    value.items.every(isRubricItem)
  );
}

export function readTestCase(value: unknown, testCaseId: string): TestCase {
  if (!isRecord(value)) throw new Error("Invalid test case response");
  if (
    !isUuid(value.test_case_id) ||
    value.test_case_id.toLowerCase() !== testCaseId.toLowerCase() ||
    !isUuid(value.skill_id) ||
    ![value.name, value.user_prompt].every((field) => typeof field === "string") ||
    ![value.created_at, value.updated_at].every(isTimestamp) ||
    !isCriteria(value.acceptance_criteria) ||
    !isStringArray(value.simulated_user_facts) ||
    (value.rubric !== undefined && !isRubric(value.rubric))
  )
    throw new Error("Invalid test case response");
  return value as TestCase;
}

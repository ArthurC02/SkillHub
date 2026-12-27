type CriterionObservation = { text?: string; result?: string; reason?: string };

type EvaluationObservation = {
  evaluation_available?: boolean;
  status?: string;
  overall?: string;
  summary?: string;
  criterion_results?: CriterionObservation[];
  evidence_complete?: boolean;
  truncated?: boolean;
  omitted_criteria?: number;
  omitted_findings?: number;
};

export type RunObservation = {
  kind: "run";
  run_id: string;
  execution_status: string;
  evaluation?: EvaluationObservation;
};

type Observation =
  | RunObservation
  | { kind: "evaluation"; evaluation: EvaluationObservation }
  | { kind: "fetch"; fetch: { url: string; status: string; bytes?: number; text?: string } }
  | { kind: "raw"; run_id?: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const optionalText = (value: unknown) => value === undefined || typeof value === "string";

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function readEvaluation(value: unknown): EvaluationObservation | undefined {
  if (!isRecord(value)) return undefined;
  if (
    ![value.evaluation_available, value.evidence_complete, value.truncated].every(
      (field) => field === undefined || typeof field === "boolean",
    ) ||
    ![value.omitted_criteria, value.omitted_findings].every(
      (field) => field === undefined || isNonNegativeInteger(field),
    ) ||
    ![value.status, value.overall, value.summary].every(optionalText) ||
    (value.criterion_results !== undefined &&
      (!Array.isArray(value.criterion_results) ||
        !value.criterion_results.every(
          (item) => isRecord(item) && [item.text, item.result, item.reason].every(optionalText),
        )))
  )
    return undefined;
  return value.evaluation_available === false
    ? { evaluation_available: false }
    : (value as EvaluationObservation);
}

export function readToolObservation(raw: string): Observation {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { kind: "raw" };
  }
  if (!isRecord(value)) return { kind: "raw" };
  const unreadable = {
    kind: "raw" as const,
    run_id: typeof value.run_id === "string" ? value.run_id : undefined,
  };
  if (value.fetch !== undefined) {
    const fetch = value.fetch;
    if (
      !isRecord(fetch) ||
      typeof fetch.url !== "string" ||
      typeof fetch.status !== "string" ||
      value.run_id !== undefined ||
      value.evaluation !== undefined
    )
      return unreadable;
    return {
      kind: "fetch",
      fetch: {
        url: fetch.url,
        status: fetch.status,
        bytes: isNonNegativeInteger(fetch.bytes) ? fetch.bytes : undefined,
        text: typeof fetch.text === "string" ? fetch.text : undefined,
      },
    };
  }
  const evaluation = value.evaluation === undefined ? undefined : readEvaluation(value.evaluation);
  if (value.evaluation !== undefined && !evaluation) return unreadable;
  if (value.run_id !== undefined || value.execution_status !== undefined) {
    if (typeof value.run_id !== "string" || typeof value.execution_status !== "string")
      return unreadable;
    return {
      kind: "run",
      run_id: value.run_id,
      execution_status: value.execution_status,
      evaluation,
    };
  }
  return evaluation ? { kind: "evaluation", evaluation } : unreadable;
}

const FETCH_STATUS_LABEL: Record<string, string> = {
  ok: "已讀取",
  blocked: "被拒絕或被網路環境擋住（不重試）",
  not_found: "頁面不存在",
  unsupported: "不是文字頁面",
  network_error: "網路錯誤（重試一次仍失敗）",
  declined: "使用者不同意",
};

const ROUND_OVERALL_LABEL: Record<string, string> = {
  met: "達成",
  partially_met: "部分達成",
  not_met: "未達成",
  undetermined: "無法判定",
};

const CRITERION_RESULT_LABEL: Record<string, string> = {
  passed: "通過",
  failed: "不通過",
  undetermined: "無法判定",
};

export function fetchStatusLabel(status: string): string {
  return Object.hasOwn(FETCH_STATUS_LABEL, status)
    ? FETCH_STATUS_LABEL[status]!
    : status || "讀取狀態未提供";
}

export function observationEvaluationLabel(evaluation: EvaluationObservation | undefined): string {
  if (!evaluation || evaluation.evaluation_available === false) return "無評估";
  if (evaluation.status === "pending") return "評估中";
  if (evaluation.status === "failed") return "評估失敗";
  if (evaluation.status !== undefined && evaluation.status !== "completed")
    return evaluation.status ? `狀態：${evaluation.status}` : "評估狀態未提供";
  const overall = evaluation.overall;
  const label = overall
    ? Object.hasOwn(ROUND_OVERALL_LABEL, overall)
      ? ROUND_OVERALL_LABEL[overall]!
      : overall
    : "評估結果未提供";
  if (
    evaluation.truncated ||
    (evaluation.omitted_criteria ?? 0) > 0 ||
    (evaluation.omitted_findings ?? 0) > 0
  )
    return `${label}（回饋已截斷）`;
  return evaluation.evidence_complete === false ? `${label}（證據不完整）` : label;
}

export function criterionResultLabel(result: string | undefined): string {
  return result && Object.hasOwn(CRITERION_RESULT_LABEL, result)
    ? CRITERION_RESULT_LABEL[result]!
    : result || "無結果";
}

export function criterionCountsText(results: CriterionObservation[]): string {
  const count = (result: string) => results.filter((item) => item.result === result).length;
  const unknown = results.filter(
    (item) => !["passed", "failed", "undetermined"].includes(item.result ?? ""),
  ).length;
  return `通過 ${count("passed")}／不通過 ${count("failed")}／無法判定 ${count("undetermined")}${unknown ? `／判定未確認 ${unknown}` : ""}`;
}

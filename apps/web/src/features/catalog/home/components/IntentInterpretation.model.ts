import type { SearchIntent } from "../../../../core/api/types";
import {
  correctedSearchText,
  INTENT_FIELDS,
  INTENT_FIELD_LIMIT,
  INTENT_KEYWORD_LIMIT,
  INTENT_KEYWORD_LENGTH,
  readSearchCorrection,
} from "../../../../core/api/searchIntent";

export const INTENT_LABELS = {
  input: "輸入",
  output: "輸出",
  tools: "工具",
  data: "資料",
  environment: "環境",
};

export type CorrectionIssue = {
  field?: keyof SearchIntent | "keywords";
  message: string;
};

function draftCorrection(intent: SearchIntent, keywords: string) {
  const normalized = { ...intent };
  for (const field of INTENT_FIELDS) {
    if (!normalized[field]?.trim()) normalized[field] = null;
  }
  return {
    intent: normalized,
    keywords: keywords
      .split("\n")
      .map((text) => text.trim())
      .filter(Boolean),
  };
}

export function correctionFromDraft(intent: SearchIntent, keywords: string) {
  return readSearchCorrection(JSON.stringify(draftCorrection(intent, keywords)));
}

export function correctionIssue(
  error: unknown,
  intent: SearchIntent,
  keywords: string,
): CorrectionIssue {
  const correction = draftCorrection(intent, keywords);
  const field = INTENT_FIELDS.find(
    (key) => [...(correction.intent[key] ?? "")].length > INTENT_FIELD_LIMIT,
  );
  if (field) {
    const length = [...correction.intent[field]!].length;
    return {
      field,
      message: `「${INTENT_LABELS[field]}」最多 ${INTENT_FIELD_LIMIT} 字，目前 ${length} 字，請縮短後再搜尋。`,
    };
  }
  if (correction.keywords.length > INTENT_KEYWORD_LIMIT)
    return {
      field: "keywords",
      message: `檢索關鍵詞最多 ${INTENT_KEYWORD_LIMIT} 組，目前 ${correction.keywords.length} 組；請刪除多餘的一行。`,
    };
  const index = correction.keywords.findIndex((word) => [...word].length > INTENT_KEYWORD_LENGTH);
  if (index !== -1)
    return {
      field: "keywords",
      message: `第 ${index + 1} 組關鍵詞最多 ${INTENT_KEYWORD_LENGTH} 字，目前 ${[...correction.keywords[index]].length} 字，請縮短這一組。`,
    };
  const length = [...correctedSearchText(correction)].length;
  if (length > INTENT_FIELD_LIMIT)
    return {
      message: `五欄理解與關鍵詞合計最多 ${INTENT_FIELD_LIMIT} 字，目前 ${length} 字，請縮短後再搜尋。`,
    };
  return { message: error instanceof Error ? error.message : "搜尋修正內容無效。" };
}

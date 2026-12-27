import { useId, useLayoutEffect, useRef, useState, type FormEvent, type RefObject } from "react";
import type {
  SearchCorrection,
  SearchIntent,
  SearchInterpretation,
} from "../../../../core/api/types";
import {
  emptySearchIntent,
  correctedSearchText,
  INTENT_FIELDS,
  INTENT_FIELD_LIMIT,
  INTENT_KEYWORD_LIMIT,
  INTENT_KEYWORD_LENGTH,
} from "../../../../core/api/searchIntent";
import {
  correctionFromDraft,
  correctionIssue,
  INTENT_LABELS as labels,
  type CorrectionIssue,
} from "./IntentInterpretation.model";
import "./IntentInterpretation.css";

export function IntentInterpretation({
  interpretation,
  onCorrect,
  onContinuationTarget,
}: {
  interpretation: SearchInterpretation;
  onCorrect: (correction: SearchCorrection, clearFilters?: boolean) => void;
  onContinuationTarget?: (element: HTMLElement | null) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [intent, setIntent] = useState(interpretation.intent);
  const [keywords, setKeywords] = useState(interpretation.keywords.join("\n"));
  const [error, setError] = useState<CorrectionIssue | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const analyzed = interpretation.status === "analyzed" || interpretation.status === "corrected";

  useLayoutEffect(() => {
    if (!error) return;
    const target = form.current?.querySelector<HTMLElement>(
      error.field ? `[name="${error.field}"]` : '[role="alert"]',
    );
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: "center", behavior: "instant" });
  }, [error]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const correction = correctionFromDraft(intent, keywords);
      setError(null);
      onCorrect(correction);
      setEditing(false);
    } catch (caught) {
      setError(correctionIssue(caught, intent, keywords));
    }
  }

  return (
    <section className="intent-interpretation" aria-label="搜尋理解">
      <h2 ref={onContinuationTarget} tabIndex={-1}>
        {interpretation.status === "corrected" ? "你修正的搜尋理解" : "系統如何理解任務"}
      </h2>
      {interpretation.status === "fallback" && (
        <p role="status" className="notice">
          意圖分析暫時無法使用，這次以原句搜尋。你仍可自行修正。
        </p>
      )}
      <dl>
        {INTENT_FIELDS.map((field) => (
          <div key={field}>
            <dt>{labels[field]}</dt>
            <dd>{analyzed ? (interpretation.intent[field] ?? "未提及") : "未測量"}</dd>
          </div>
        ))}
      </dl>
      <p>
        檢索內容：
        {(interpretation.status === "corrected"
          ? correctedSearchText(interpretation)
          : interpretation.keywords.join("、")) || "使用原句"}
      </p>
      <button type="button" aria-expanded={editing} onClick={() => setEditing(!editing)}>
        修正搜尋理解
      </button>
      <button
        type="button"
        onClick={() => onCorrect({ intent: emptySearchIntent(), keywords: [] }, true)}
      >
        捨棄理解與篩選，以原句搜尋
      </button>
      {editing && (
        <IntentForm
          formRef={form}
          intent={intent}
          keywords={keywords}
          error={error}
          onSubmit={submit}
          onIntentChange={(field, value) => {
            setIntent({ ...intent, [field]: value || null });
            setError(null);
          }}
          onKeywordsChange={(value) => {
            setKeywords(value);
            setError(null);
          }}
        />
      )}
    </section>
  );
}

function IntentForm({
  formRef,
  intent,
  keywords,
  error,
  onSubmit,
  onIntentChange,
  onKeywordsChange,
}: {
  formRef: RefObject<HTMLFormElement | null>;
  intent: SearchIntent;
  keywords: string;
  error: CorrectionIssue | null;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onIntentChange: (field: keyof SearchIntent, value: string) => void;
  onKeywordsChange: (value: string) => void;
}) {
  const id = useId(),
    errorId = id + "-error";
  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      aria-describedby={error && !error.field ? errorId : undefined}
    >
      <p className="note">
        五欄理解與關鍵詞合計最多 {INTENT_FIELD_LIMIT} 字，留白表示未提及；搜尋仍保留原始任務描述。
      </p>
      {error && !error.field && (
        <p id={errorId} role="alert" tabIndex={-1}>
          {error.message}
        </p>
      )}
      {INTENT_FIELDS.map((field) => (
        <div className="field" key={field}>
          <label htmlFor={id + "-" + field}>{labels[field]}</label>
          {error?.field === field && (
            <p id={errorId} role="alert">
              {error.message}
            </p>
          )}
          <input
            id={id + "-" + field}
            name={field}
            value={intent[field] ?? ""}
            aria-invalid={error?.field === field ? true : undefined}
            aria-describedby={error?.field === field ? errorId : undefined}
            onChange={(event) => onIntentChange(field, event.target.value)}
          />
        </div>
      ))}
      <div className="field">
        <label htmlFor={id + "-keywords"}>檢索關鍵詞（一行一組）</label>
        {error?.field === "keywords" && (
          <p id={errorId} role="alert">
            {error.message}
          </p>
        )}
        <textarea
          id={id + "-keywords"}
          name="keywords"
          value={keywords}
          aria-invalid={error?.field === "keywords" ? true : undefined}
          aria-describedby={error?.field === "keywords" ? errorId : undefined}
          onChange={(event) => onKeywordsChange(event.target.value)}
        />
        <p className="note">
          最多 {INTENT_KEYWORD_LIMIT} 組，每組最多 {INTENT_KEYWORD_LENGTH}{" "}
          字；五欄與關鍵詞全部留白才使用原句。
        </p>
      </div>
      <button type="submit">套用修正並搜尋</button>
    </form>
  );
}

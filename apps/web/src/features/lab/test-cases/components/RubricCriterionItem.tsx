import { RubricItemTextMaxLength } from "@skillhub/api-client-ts/limits";
import { useRef, useState } from "react";
import type { RubricItem } from "../../testcases.service";
import { textLengthReason } from "../test-cases.model";
import { useRevealOnChange } from "../../../../shared/ui/useRevealOnChange";
import { useFieldFeedback } from "../../../../shared/ui/useFieldFeedback";
import { useTestCaseDraft } from "./TestCaseDraftGuard";

export function RubricCriterionItem({
  criterionId,
  criterionText,
  item,
  onUpdate,
  pending,
}: {
  criterionId: string;
  criterionText: string;
  item: RubricItem | undefined;
  onUpdate: (patch: Partial<RubricItem>) => void;
  pending: boolean;
}) {
  const text = item?.text ?? "";
  const problem =
    text.trim() === "" ? null : textLengthReason(text, "Rubric 說明", RubricItemTextMaxLength);
  const problemNote = useRevealOnChange<HTMLParagraphElement>(problem);
  const weightInput = useRef<HTMLInputElement>(null);
  const [weightIncomplete, setWeightIncomplete] = useState(false);
  const weightProblem = weightIncomplete
    ? "權重還不是完整數字，請補完，或清空後不設定權重。"
    : null;
  const weightFeedback = useFieldFeedback<HTMLParagraphElement>(weightProblem);
  useTestCaseDraft(`rubric-weight-${criterionId}`, weightIncomplete);
  return (
    <li className="criterion">
      <fieldset>
        <legend className="note">驗收條件：{criterionText}</legend>
        <label htmlFor={`rubric-${criterionId}`} className="note">
          這一條的 rubric 說明（留空＝這條沒有 rubric）
        </label>
        <br />
        <textarea
          id={`rubric-${criterionId}`}
          rows={3}
          cols={60}
          value={text}
          aria-invalid={problem !== null}
          aria-describedby={problem ? `rubric-size-${criterionId}` : undefined}
          onChange={(e) => onUpdate({ text: e.target.value })}
          readOnly={pending}
        />
        {problem && (
          <p className="note" role="status" id={`rubric-size-${criterionId}`} ref={problemNote}>
            {problem}
          </p>
        )}
        <p ref={weightFeedback}>
          <label htmlFor={`rubric-weight-${criterionId}`}>權重</label>{" "}
          <input
            id={`rubric-weight-${criterionId}`}
            type="number"
            step="any"
            size={4}
            ref={weightInput}
            value={item?.weight ?? ""}
            readOnly={pending}
            aria-invalid={weightIncomplete}
            aria-describedby={weightProblem ? `rubric-weight-reason-${criterionId}` : undefined}
            onInput={(e) => {
              const input = e.currentTarget;
              const weight = input.value === "" ? undefined : input.valueAsNumber;
              const incomplete =
                input.validity.badInput || (weight !== undefined && !Number.isFinite(weight));
              setWeightIncomplete(incomplete);
              onUpdate({ weight: incomplete ? undefined : weight });
            }}
          />{" "}
          <label htmlFor={`rubric-evidence-${criterionId}`}>
            <input
              id={`rubric-evidence-${criterionId}`}
              type="checkbox"
              checked={item?.evidence_required ?? false}
              disabled={pending}
              onChange={(e) => onUpdate({ evidence_required: e.target.checked })}
            />{" "}
            要求引出原文
          </label>
          {weightProblem && (
            <>
              <br />
              <span className="note" role="status" id={`rubric-weight-reason-${criterionId}`}>
                {weightProblem}
              </span>{" "}
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  if (weightInput.current) weightInput.current.value = "";
                  setWeightIncomplete(false);
                  onUpdate({ weight: undefined });
                  weightInput.current?.focus();
                }}
              >
                清空權重
              </button>
            </>
          )}
        </p>
      </fieldset>
    </li>
  );
}

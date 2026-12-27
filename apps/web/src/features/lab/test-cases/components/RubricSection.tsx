import { RubricItemTextMaxLength, RubricVersionMaxLength } from "@skillhub/api-client-ts/limits";
import { useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useUpdateTestCase } from "../../testcases.service";
import type { Rubric, RubricItem, TestCase } from "../../testcases.service";
import { MutationError } from "./MutationError";
import { RubricCriterionItem } from "./RubricCriterionItem";
import { textLengthReason } from "../test-cases.model";
import { useRevealOnChange } from "../../../../shared/ui/useRevealOnChange";
import { useTestCaseDraft } from "./TestCaseDraftGuard";

type RubricBlocker = { field: "version" | "item"; id: string; say: string };
type RubricDraft = { version?: string; items?: Record<string, Partial<RubricItem>> };

function saveRubricDraft(
  save: ReturnType<typeof useUpdateTestCase>,
  rubric: Rubric | null,
  submitted: RubricDraft | null,
  setDraft: Dispatch<SetStateAction<RubricDraft | null>>,
) {
  save.mutate(
    { rubric },
    { onSuccess: () => setDraft((current) => (current === submitted ? null : current)) },
  );
}

function updateRubricDraft(
  save: ReturnType<typeof useUpdateTestCase>,
  setDraft: Dispatch<SetStateAction<RubricDraft | null>>,
  id: string,
  patch: Partial<RubricItem>,
) {
  save.reset();
  setDraft((current) => ({
    ...current,
    items: { ...current?.items, [id]: { ...current?.items?.[id], ...patch } },
  }));
}

function rubricBlocker(version: string, items: RubricItem[]): RubricBlocker | null {
  if (items.length === 0) return null;
  if (version.trim() === "") {
    return {
      field: "version",
      id: "rubric-version-reason",
      say: "還不能儲存，因為 Rubric 版本是空的。有內容的 rubric 一定要有版本——評估報告要記下這次判定是在哪個版本下做的。",
    };
  }
  const versionProblem = textLengthReason(version.trim(), "Rubric 版本", RubricVersionMaxLength);
  if (versionProblem) return { field: "version", id: "rubric-version-reason", say: versionProblem };
  for (const item of items) {
    const problem = textLengthReason(item.text, "Rubric 說明", RubricItemTextMaxLength);
    if (problem) return { field: "item", id: `rubric-size-${item.id}`, say: problem };
  }
  return null;
}

function rubricDiffersFromStored(
  version: string,
  criteria: TestCase["acceptance_criteria"],
  currentItems: Record<string, RubricItem>,
  stored: Rubric | undefined,
) {
  const storedItems = new Map((stored?.items ?? []).map((item) => [item.id, item]));
  return (
    version !== (stored?.version ?? "") ||
    criteria.some(({ id }) => {
      const current = currentItems[id];
      const original = storedItems.get(id);
      return (
        current.text !== (original?.text ?? "") ||
        current.weight !== original?.weight ||
        current.evidence_required !== (original?.evidence_required ?? false)
      );
    }) ||
    (stored?.items ?? []).some((item) => !criteria.some(({ id }) => id === item.id))
  );
}

function rubricDraftIsDirty({
  version,
  criteria,
  currentItems,
  stored,
  draft,
  pending,
}: {
  version: string;
  criteria: TestCase["acceptance_criteria"];
  currentItems: Record<string, RubricItem>;
  stored: Rubric | undefined;
  draft: RubricDraft | null;
  pending: boolean;
}): boolean {
  const changed = rubricDiffersFromStored(version, criteria, currentItems, stored);
  return (draft !== null && changed) || pending;
}

function rubricItems(testCase: TestCase, draft: RubricDraft | null) {
  const storedItems = new Map((testCase.rubric?.items ?? []).map((item) => [item.id, item]));
  return Object.fromEntries(
    testCase.acceptance_criteria.map(({ id }) => [
      id,
      {
        id,
        text: "",
        evidence_required: false,
        ...storedItems.get(id),
        ...draft?.items?.[id],
      },
    ]),
  );
}

export function RubricSection({ testCase }: { testCase: TestCase }) {
  const fields = useRef<HTMLUListElement>(null);
  const stored = testCase.rubric;
  const [draft, setDraft] = useState<RubricDraft | null>(null);
  const version = draft?.version ?? stored?.version ?? "";
  const items = rubricItems(testCase, draft);
  const save = useUpdateTestCase(testCase.test_case_id);
  const list = testCase.acceptance_criteria
    .map((c) => items[c.id])
    .filter((i): i is RubricItem => i !== undefined && i.text.trim() !== "");
  const blocker = rubricBlocker(version, list);
  const versionProblem = blocker?.field === "version" ? blocker.say : null;
  const versionProblemNote = useRevealOnChange<HTMLSpanElement>(versionProblem);
  useTestCaseDraft(
    "rubric-version",
    rubricDraftIsDirty({
      version,
      criteria: testCase.acceptance_criteria,
      currentItems: items,
      stored,
      draft,
      pending: save.isPending,
    }),
  );
  const saveRubric = () => {
    const invalidWeight = fields.current?.querySelector<HTMLInputElement>(
      'input[aria-invalid="true"]',
    );
    if (invalidWeight) {
      invalidWeight.focus({ preventScroll: true });
      invalidWeight.scrollIntoView({ block: "center" });
      return;
    }
    saveRubricDraft(
      save,
      list.length === 0 ? null : { version: version.trim(), items: list },
      draft,
      setDraft,
    );
  };

  const used = list.length;

  return (
    <>
      <h3>Rubric（選用）</h3>
      <p className="note" data-role="evidence">
        Rubric 補充每條驗收條件的「怎樣算過」與引文要求；平台不拿權重計分。
      </p>
      {testCase.acceptance_criteria.length === 0 ? (
        <p>要先有驗收條件才能寫 rubric——rubric 的每一條都是掛在某一條驗收條件上的。</p>
      ) : (
        <>
          <p>
            <label htmlFor="rubric-version">Rubric 版本</label>{" "}
            <input
              id="rubric-version"
              value={version}
              onChange={(e) => {
                save.reset();
                const value = e.target.value;
                setDraft((current) => ({ ...current, version: value }));
              }}
              readOnly={save.isPending}
              size={40}
              aria-invalid={versionProblem !== null}
              aria-describedby={versionProblem ? "rubric-version-reason" : undefined}
              placeholder="例如 content-007/writing/v1"
            />
            <br />
            {versionProblem && (
              <>
                <span
                  id="rubric-version-reason"
                  className="note"
                  role="status"
                  ref={versionProblemNote}
                >
                  {versionProblem}
                </span>
                <br />
              </>
            )}
            <span className="note" data-role="evidence">
              改動文字、權重或引文要求會建立新版本；評估報告會記下版本。
            </span>
          </p>
          <ul className="criterion-list" data-role="evidence" ref={fields}>
            {testCase.acceptance_criteria.map((c) => (
              <RubricCriterionItem
                key={c.id}
                criterionId={c.id}
                criterionText={c.text}
                item={items[c.id]}
                onUpdate={(patch) => updateRubricDraft(save, setDraft, c.id, patch)}
                pending={save.isPending}
              />
            ))}
          </ul>
          <button
            type="button"
            disabled={save.isPending || blocker !== null}
            aria-describedby={blocker?.id}
            onClick={saveRubric}
          >
            {save.isPending ? "儲存中…" : "儲存 Rubric"}
          </button>{" "}
          <span className="note">
            {used === 0
              ? "目前沒有任何一條有內容，儲存等於移除這個測試題的 rubric。"
              : `目前 ${used} 條有內容。`}
          </span>
          {save.isSuccess && <p role="status">已儲存。</p>}
          <MutationError error={save.error} what="Rubric" fallback="儲存沒有成功，可以再試一次。" />
        </>
      )}
    </>
  );
}

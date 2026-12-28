import { useState } from "react";
import { useUpdateTestCase } from "../../testcases.service";
import type { TestCase } from "../../testcases.service";
import {
  MAX_NAME_CHARS,
  MAX_PROMPT_CHARS,
  SAVE_FAILED,
  oversizeReason,
  textLengthReason,
} from "../test-cases.model";
import { MutationError } from "./MutationError";

function SizeReason({ id, reason }: { id: string; reason: string | null }) {
  if (!reason) return null;
  return (
    <span id={id} className="note" role="status">
      {reason}
    </span>
  );
}

export function PromptForm({ testCase }: { testCase: TestCase }) {
  const [draft, setDraft] = useState<{ name?: string; prompt?: string } | null>(null);
  const name = draft?.name ?? testCase.name;
  const prompt = draft?.prompt ?? testCase.user_prompt;
  const sizeReason = oversizeReason(name, prompt);
  const nameReason = textLengthReason(name.trim(), "名稱", MAX_NAME_CHARS);
  const promptReason = textLengthReason(prompt.trim(), "Prompt ", MAX_PROMPT_CHARS);
  const save = useUpdateTestCase(testCase.test_case_id);

  return (
    <>
      <h2>名稱與 User Prompt</h2>
      <p className="field">
        <label htmlFor="edit-name">名稱</label>
        <input
          id="edit-name"
          value={name}
          onChange={(e) => {
            save.reset();
            const value = e.target.value;
            setDraft((current) => ({ ...current, name: value }));
          }}
          readOnly={save.isPending}
          size={40}
          aria-invalid={nameReason !== null}
          aria-describedby={nameReason ? "edit-name-reason" : undefined}
        />{" "}
        <span className="note">名稱最多 {MAX_NAME_CHARS} 個字。</span>
        <SizeReason id="edit-name-reason" reason={nameReason} />
      </p>
      <p className="field">
        <label htmlFor="edit-prompt">User Prompt</label>
        <textarea
          id="edit-prompt"
          rows={5}
          cols={60}
          value={prompt}
          onChange={(e) => {
            save.reset();
            const value = e.target.value;
            setDraft((current) => ({ ...current, prompt: value }));
          }}
          readOnly={save.isPending}
          aria-invalid={promptReason !== null}
          aria-describedby={promptReason ? "edit-prompt-reason" : undefined}
        />
        <br />
        <span className="note">User Prompt 最多 {MAX_PROMPT_CHARS} 個字。</span>
        <SizeReason id="edit-prompt-reason" reason={promptReason} />
      </p>
      <button
        type="button"
        disabled={
          save.isPending || prompt.trim() === "" || name.trim() === "" || sizeReason !== null
        }
        aria-describedby={
          name.trim() === "" || prompt.trim() === ""
            ? "edit-required-reason"
            : nameReason
              ? "edit-name-reason"
              : promptReason
                ? "edit-prompt-reason"
                : undefined
        }
        onClick={() => {
          if (sizeReason) return;
          const submitted = draft;
          save.mutate(
            { name, user_prompt: prompt },
            { onSuccess: () => setDraft((current) => (current === submitted ? null : current)) },
          );
        }}
      >
        {save.isPending ? "儲存中…" : "儲存"}
      </button>{" "}
      {(name.trim() === "" || prompt.trim() === "") && (
        <span id="edit-required-reason" className="note" role="status">
          還不能儲存，因為：
          {[
            name.trim() === "" ? "名稱是空的" : "",
            prompt.trim() === "" ? "User Prompt 是空的" : "",
          ]
            .filter((s) => s !== "")
            .join("、")}
          。兩個都是必填。
        </span>
      )}
      {save.isSuccess && <p role="status">已儲存。</p>}
      <MutationError error={save.error} what="名稱與 User Prompt" fallback={SAVE_FAILED} />
    </>
  );
}

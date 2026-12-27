import { StrictMode, act, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ActionForm } from "./ActionForm";
import { WriteFailure } from "./WriteFailure";

let container: HTMLDivElement;
let root: Root;
let scrolled: Element[];
let originalScroll: typeof HTMLElement.prototype.scrollIntoView | undefined;

beforeEach(() => {
  scrolled = [];
  originalScroll = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = function () {
    scrolled.push(this);
  };
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  if (originalScroll) HTMLElement.prototype.scrollIntoView = originalScroll;
  else delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
});

async function type(selector: string, value: string) {
  const input = container.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return input;
}

test.each([
  {
    name: "a changed reason",
    target: "node-1",
    note: "updated reason",
    sentNote: "updated reason",
    confirmed: false,
  },
  { name: "a blank reason", target: "node-1", note: "  ", sentNote: null, confirmed: false },
  {
    name: "a trim-equivalent reason",
    target: "node-1",
    note: " reason ",
    sentNote: "reason",
    confirmed: true,
  },
  {
    name: "a changed target",
    target: "node-2",
    note: "reason",
    sentNote: "reason",
    confirmed: false,
  },
])("ActionForm confirmation tracks $name without losing the draft", async (scenario) => {
  const send = vi.fn();
  function Harness() {
    const [target, setTarget] = useState("node-1");
    return (
      <ActionForm
        id="decision"
        submitLabel="執行"
        confirmationLabel="確認執行"
        confirmationScope={`本次處理 ${target}，其他對象不受影響。`}
        contextKey={target}
        pending={false}
        error={undefined}
        onSubmit={(note) => send({ target, note })}
      >
        <input id="subject" value={target} onChange={(event) => setTarget(event.target.value)} />
      </ActionForm>
    );
  }
  await act(async () => root.render(<Harness />));
  const button = (name: string) =>
    Array.from(container.querySelectorAll("button")).find((b) => b.textContent === name);
  const note = await type("#decision-note", "reason");
  await act(async () => button("執行")!.click());
  expect(button("確認執行")).toBe(document.activeElement);
  expect(button("確認執行")?.getAttribute("aria-describedby")).toBe("decision-scope");
  expect(send).not.toHaveBeenCalled();

  const editing = scenario.target === "node-1" ? note : container.querySelector("#subject")!;
  await act(async () => (editing as HTMLElement).focus());
  await type("#subject", scenario.target);
  await type("#decision-note", scenario.note);
  expect(Boolean(button("確認執行"))).toBe(scenario.confirmed);
  expect(button(scenario.confirmed ? "確認執行" : "執行")?.disabled).toBe(
    scenario.sentNote === null,
  );
  expect(note.value).toBe(scenario.note);
  expect(container.querySelector<HTMLInputElement>("#subject")?.value).toBe(scenario.target);
  expect(document.activeElement).toBe(editing);
  await act(async () =>
    container
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  expect(send).not.toHaveBeenCalled();
  if (scenario.sentNote === null) {
    expect(button("執行")?.getAttribute("aria-describedby")).toBe("decision-why");
    expect(container.querySelector("#decision-why")?.textContent).toBe(
      "「執行」要等上面的欄位都填好。",
    );
    return;
  }
  if (!scenario.confirmed) await act(async () => button("執行")!.click());
  expect(container.querySelector("#decision-scope")?.textContent).toBe(
    `本次處理 ${scenario.target}，其他對象不受影響。`,
  );
  await act(async () => button("確認執行")!.click());
  expect(send.mock.calls).toEqual([[{ target: scenario.target, note: scenario.sentNote }]]);
});

for (const scenario of [
  { name: "unmanaged", reveal: undefined, first: 1, next: 2 },
  { name: "parent-managed", reveal: false, first: 0, next: 0 },
]) {
  test(`WriteFailure reveals each new ${scenario.name} failure only under its owner`, async () => {
    const render = (error: unknown) =>
      act(async () => {
        root.render(
          <StrictMode>
            <WriteFailure error={error} reveal={scenario.reveal} />
          </StrictMode>,
        );
      });
    await render(undefined);
    expect(scrolled).toHaveLength(0);
    const error = new Error("first unknown result");
    await render(error);
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "無法確認操作是否完成；請先重新整理目前狀態，再決定是否重試。",
    );
    expect(scrolled).toHaveLength(scenario.first);
    await render(error);
    expect(scrolled).toHaveLength(scenario.first);
    await render(new Error("next unknown result"));
    expect(scrolled).toHaveLength(scenario.next);
  });
}

for (const outcome of ["error", "success"] as const) {
  for (const owner of ["submitted form", "another control", "new draft"] as const) {
    test(`ActionForm follows each ${outcome} result while respecting focus on ${owner}`, async () => {
      let respond!: () => void;
      function Harness() {
        const [subject, setSubject] = useState("first decision");
        const [pending, setPending] = useState(false);
        const [error, setError] = useState<unknown>();
        const [done, setDone] = useState<string>();
        useEffect(() => {
          respond = () => {
            setPending(false);
            if (outcome === "error") setError(new Error("outcome unavailable"));
            else setDone("動作已完成。");
          };
        });
        return (
          <>
            <ActionForm
              id="decision"
              submitLabel="確認"
              contextKey={subject}
              pending={pending}
              error={error}
              done={done}
              onSubmit={() => {
                setError(undefined);
                setDone(undefined);
                setPending(true);
              }}
            >
              <input
                id="subject"
                value={subject}
                onChange={(event) => setSubject(event.target.value)}
              />
            </ActionForm>
            <button id="other" type="button">
              其他操作
            </button>
          </>
        );
      }
      await act(async () =>
        root.render(
          <StrictMode>
            <Harness />
          </StrictMode>,
        ),
      );
      await type("#decision-note", "verified reason");
      const submit = container.querySelector<HTMLButtonElement>('button[type="submit"]')!;
      const send = () =>
        act(async () => {
          submit.focus();
          submit.click();
        });
      await send();
      expect(submit.disabled).toBe(true);
      expect(document.activeElement).toBe(submit);
      let preserved: HTMLElement | undefined;
      if (owner === "another control") {
        preserved = container.querySelector<HTMLElement>("#other")!;
        await act(async () => preserved!.focus());
      } else if (owner === "new draft") {
        preserved = container.querySelector<HTMLElement>("#subject")!;
        await act(async () => preserved!.focus());
        await type("#subject", "next decision");
      }
      await act(async () => respond());
      const selector = outcome === "error" ? '[role="alert"]' : '[role="status"]';
      if (owner === "new draft") {
        expect(container.querySelector(selector)).toBeNull();
        expect(document.activeElement).toBe(preserved);
        expect(scrolled).toHaveLength(0);
        return;
      }
      const expected =
        outcome === "error"
          ? "無法確認操作是否完成；請先重新整理目前狀態，再決定是否重試。"
          : "動作已完成。";
      expect(container.querySelector(selector)?.textContent).toBe(expected);
      if (owner === "another control") {
        expect(document.activeElement).toBe(preserved);
        expect(scrolled).toHaveLength(0);
        return;
      }
      expect(document.activeElement?.contains(container.querySelector(selector))).toBe(true);
      expect(scrolled).toHaveLength(1);
      expect(scrolled[0]).toBe(document.activeElement);
      await type("#subject", "second decision");
      await send();
      await act(async () => respond());
      expect(container.querySelector(selector)?.textContent).toBe(expected);
      expect(document.activeElement?.contains(container.querySelector(selector))).toBe(true);
      expect(scrolled).toHaveLength(2);
    });
  }
}

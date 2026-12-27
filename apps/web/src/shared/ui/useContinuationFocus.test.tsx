import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useContinuationFocus } from "./useContinuationFocus";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function Continuation({ available }: { available: boolean }) {
  const download = useRef<HTMLButtonElement>(null);
  useContinuationFocus("request-1", available, download);
  return (
    <>
      <input aria-label="搜尋" defaultValue="搜尋草稿" />
      <main id="main-content" tabIndex={-1}>
        <button ref={download}>下載套件</button>
      </main>
    </>
  );
}

test.each(["main", "input"])(
  "a delayed continuation respects a pending focus change to %s",
  async (target) => {
    await act(async () => root.render(<Continuation available={false} />));
    const waitingTarget = container.querySelector<HTMLElement>(target)!;
    waitingTarget.focus();
    await act(async () => root.render(<Continuation available />));
    expect(document.activeElement).toBe(
      target === "main" ? container.querySelector("button") : waitingTarget,
    );
    expect(container.querySelector("input")!.value).toBe("搜尋草稿");
  },
);

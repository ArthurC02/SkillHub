import { StrictMode, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useFieldFeedback } from "./useFieldFeedback";

let container: HTMLDivElement;
let root: Root;
let scroll: ReturnType<typeof vi.fn>;
let originalScroll: PropertyDescriptor | undefined;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  originalScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
  scroll = vi.fn();
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: scroll,
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  if (originalScroll)
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", originalScroll);
  else delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
  vi.unstubAllGlobals();
});

function Field({ message }: { message: string | null }) {
  const ref = useFieldFeedback<HTMLDivElement>(message);
  return (
    <>
      <input aria-label="Other" />
      <div ref={ref} className="feedback-field">
        <span>{message}</span>
        <input aria-label="Field" />
      </div>
    </>
  );
}

async function render(message: string | null) {
  await act(async () =>
    root.render(
      <StrictMode>
        <Field message={message} />
      </StrictMode>,
    ),
  );
}

const input = () => container.querySelector<HTMLInputElement>('[aria-label="Field"]')!;
const other = () => container.querySelector<HTMLInputElement>('[aria-label="Other"]')!;

test("new feedback reveals the whole active field without moving focus", async () => {
  await render(null);
  input().focus();
  await render("請修正欄位");
  expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: "nearest", behavior: "instant" });
  expect(scroll.mock.contexts[0]).toBe(container.querySelector(".feedback-field"));
  expect(document.activeElement).toBe(input());
  await render("請修正欄位");
  expect(scroll).toHaveBeenCalledTimes(1);
  await render("還需要修正另一項");
  expect(scroll).toHaveBeenCalledTimes(2);
});

test("new feedback leaves another input and its viewport alone", async () => {
  await render(null);
  other().focus();
  await render("請修正欄位");
  expect(scroll).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(other());
  input().focus();
  expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: "nearest", behavior: "instant" });
});

test("existing feedback is revealed when its field receives focus", async () => {
  await render("請修正欄位");
  expect(scroll).not.toHaveBeenCalled();
  input().focus();
  expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: "nearest", behavior: "instant" });
  expect(document.activeElement).toBe(input());
});

test("clearing feedback removes its focus listener", async () => {
  await render("請修正欄位");
  await render(null);
  input().focus();
  expect(scroll).not.toHaveBeenCalled();
});

test("unmount removes feedback listeners from detached fields", async () => {
  await render("請修正欄位");
  const oldInput = input();
  await act(async () => root.render(null));
  oldInput.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  expect(scroll).not.toHaveBeenCalled();
});

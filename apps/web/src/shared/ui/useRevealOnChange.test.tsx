import { StrictMode, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useRevealOnChange } from "./useRevealOnChange";

let container: HTMLDivElement;
let root: Root;
let scrollIntoView: ReturnType<typeof vi.fn>;
let originalScrollIntoView: PropertyDescriptor | undefined;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  originalScrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
  scrollIntoView = vi.fn();
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: scrollIntoView,
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  if (originalScrollIntoView) {
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", originalScrollIntoView);
  } else {
    delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
  }
  vi.unstubAllGlobals();
});

function Reveal({ message }: { message: string | null }) {
  const ref = useRevealOnChange<HTMLParagraphElement>(message);
  return <p ref={ref}>{message}</p>;
}

test("reveals only a changed nonempty message and allows it to appear again", async () => {
  await act(async () => root.render(<Reveal message={null} />));
  expect(scrollIntoView).not.toHaveBeenCalled();

  await act(async () => root.render(<Reveal message="" />));
  expect(scrollIntoView).not.toHaveBeenCalled();

  await act(async () => root.render(<Reveal message="欄位是空的" />));
  expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: "nearest" });

  await act(async () => root.render(<Reveal message="欄位是空的" />));
  expect(scrollIntoView).toHaveBeenCalledTimes(1);

  await act(async () => root.render(<Reveal message="沒有變更要存" />));
  expect(scrollIntoView).toHaveBeenCalledTimes(2);
  expect(scrollIntoView).toHaveBeenLastCalledWith({ block: "nearest" });

  await act(async () => root.render(<Reveal message="" />));
  expect(scrollIntoView).toHaveBeenCalledTimes(2);

  await act(async () => root.render(<Reveal message={null} />));
  expect(scrollIntoView).toHaveBeenCalledTimes(2);

  await act(async () => root.render(<Reveal message="沒有變更要存" />));
  expect(scrollIntoView).toHaveBeenCalledTimes(3);
  expect(container.querySelector("p")?.textContent).toBe("沒有變更要存");
});

test("does not reveal an existing message on a StrictMode mount", async () => {
  await act(async () =>
    root.render(
      <StrictMode>
        <Reveal message="欄位是空的" />
      </StrictMode>,
    ),
  );

  expect(container.querySelector("p")?.textContent).toBe("欄位是空的");
  expect(scrollIntoView).not.toHaveBeenCalled();
});

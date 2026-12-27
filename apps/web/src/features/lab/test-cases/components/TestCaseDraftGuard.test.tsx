import { StrictMode, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { TestCaseDraftGuard } from "../TestCaseDetail.page";
import { useTestCaseDraft } from "./TestCaseDraftGuard";

const blocker = vi.hoisted(() => ({ options: undefined as unknown }));

vi.mock("@tanstack/react-router", () => ({
  useBlocker: (options: unknown) => {
    blocker.options = options;
  },
}));

type BlockerOptions = {
  shouldBlockFn: (args: {
    current: { pathname: string; search?: string; hash?: string };
    next: { pathname: string; search?: string; hash?: string };
  }) => boolean;
  enableBeforeUnload: () => boolean;
  withResolver: false;
};

type FieldState = { id: string; dirty: boolean };

let container: HTMLDivElement;
let root: Root;
let confirm: ReturnType<typeof vi.fn>;
let scrollIntoView: ReturnType<typeof vi.fn>;
let originalConfirm: PropertyDescriptor | undefined;
let originalScrollIntoView: PropertyDescriptor | undefined;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  blocker.options = undefined;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  originalConfirm = Object.getOwnPropertyDescriptor(window, "confirm");
  originalScrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
  confirm = vi.fn(() => false);
  scrollIntoView = vi.fn();
  Object.defineProperty(window, "confirm", { configurable: true, value: confirm });
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: scrollIntoView,
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  if (originalConfirm) Object.defineProperty(window, "confirm", originalConfirm);
  else delete (window as Partial<Window>).confirm;
  if (originalScrollIntoView) {
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", originalScrollIntoView);
  } else {
    delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
  }
  vi.unstubAllGlobals();
});

function RegisteredField({ id, dirty }: FieldState) {
  useTestCaseDraft(id, dirty);
  return <input id={id} />;
}

function GuardedFields({ fields, testCaseId }: { fields: FieldState[]; testCaseId: string }) {
  return (
    <TestCaseDraftGuard key={testCaseId}>
      {fields.map((field) => (
        <RegisteredField key={field.id} {...field} />
      ))}
    </TestCaseDraftGuard>
  );
}

async function render(fields: FieldState[], testCaseId = "test-case-1") {
  await act(async () =>
    root.render(
      <StrictMode>
        <GuardedFields fields={fields} testCaseId={testCaseId} />
      </StrictMode>,
    ),
  );
}

function options() {
  return blocker.options as BlockerOptions;
}

const departure = {
  current: { pathname: "/lab/test-cases/test-case-1" },
  next: { pathname: "/lab/test-cases" },
};

test("blocks only dirty route departures and focuses the first dirty field when canceled", async () => {
  await render([{ id: "edit-prompt", dirty: false }]);
  expect(options().withResolver).toBe(false);
  expect(options().enableBeforeUnload()).toBe(false);
  expect(options().shouldBlockFn(departure)).toBe(false);
  expect(confirm).not.toHaveBeenCalled();

  await render([
    { id: "edit-name", dirty: true },
    { id: "edit-prompt", dirty: true },
  ]);
  expect(options().enableBeforeUnload()).toBe(true);
  const firstField = container.querySelector<HTMLInputElement>("#edit-name")!;
  firstField.value = "未儲存的名稱";
  expect(
    options().shouldBlockFn({
      current: { ...departure.current, search: "?version=1", hash: "" },
      next: { ...departure.current, search: "?version=2", hash: "#rubric" },
    }),
  ).toBe(false);
  expect(confirm).not.toHaveBeenCalled();

  expect(options().shouldBlockFn(departure)).toBe(true);
  expect(confirm).toHaveBeenCalledExactlyOnceWith(
    "有尚未儲存或確認的測試題變更。離開後，本頁未儲存的輸入不會保留。仍要離開？",
  );
  expect(firstField.value).toBe("未儲存的名稱");
  expect(document.activeElement).toBe(firstField);
  expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: "center" });

  await render([
    { id: "edit-name", dirty: false },
    { id: "edit-prompt", dirty: false },
  ]);
  expect(options().enableBeforeUnload()).toBe(false);
  expect(options().shouldBlockFn(departure)).toBe(false);
  expect(confirm).toHaveBeenCalledTimes(1);
});

test("asks once for multiple dirty fields and proceeds when departure is confirmed", async () => {
  confirm.mockReturnValue(true);
  await render([
    { id: "edit-name", dirty: true },
    { id: "edit-prompt", dirty: true },
  ]);

  expect(options().enableBeforeUnload()).toBe(true);
  expect(options().shouldBlockFn(departure)).toBe(false);
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(document.activeElement).not.toBe(container.querySelector("#edit-name"));
  expect(scrollIntoView).not.toHaveBeenCalled();
});

test("clears dirty registrations when their field unmounts", async () => {
  await render([{ id: "new-criterion", dirty: true }]);
  expect(options().enableBeforeUnload()).toBe(true);

  await act(async () => root.unmount());
  expect(options().enableBeforeUnload()).toBe(false);
  expect(options().shouldBlockFn(departure)).toBe(false);
  expect(confirm).not.toHaveBeenCalled();
});

test("starts a new guard when the test case key changes", async () => {
  await render([{ id: "edit-prompt", dirty: true }], "first-test-case");
  expect(options().enableBeforeUnload()).toBe(true);

  await render([{ id: "edit-prompt", dirty: false }], "second-test-case");
  expect(options().enableBeforeUnload()).toBe(false);
  expect(options().shouldBlockFn(departure)).toBe(false);
  expect(confirm).not.toHaveBeenCalled();
});

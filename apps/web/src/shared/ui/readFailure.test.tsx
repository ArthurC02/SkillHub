import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ApiError, SessionNotReadyError } from "../../core/api/client";
import { PageReadFailure, ReadFailure } from "./LoginRequired";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

test.each([
  [
    new ApiError(429, "太多請求了，請在 9 秒後再試。"),
    "暫時無法讀取搜尋結果。太多請求了，請在 9 秒後再試。",
  ],
  [
    new ApiError(429, "rate limit exceeded"),
    "暫時無法讀取搜尋結果。請求太頻繁了，請稍等一下再試。",
  ],
  [
    new ApiError(503, "太多請求了，請在 9 秒後再試。"),
    "暫時無法讀取搜尋結果。請再試一次，或稍後再試。",
  ],
])("a read refused with %s says %s", async (error, says) => {
  await act(async () => root.render(<ReadFailure error={error} what="搜尋結果" />));

  expect(container.querySelector('[role="alert"]')?.textContent).toBe(says);
});

test("a paused read failure preserves the error and disables its retry", async () => {
  const retry = vi.fn();
  await act(async () =>
    root.render(
      <ReadFailure error={new ApiError(503, "unavailable")} what="執行紀錄" retry={retry} paused />,
    ),
  );

  expect(container.querySelector('[role="alert"]')?.textContent).toContain("執行紀錄");
  expect(container.querySelector('[role="status"]')?.textContent).toBe(
    "等待連線以重新讀取執行紀錄；恢復連線後會繼續讀取。",
  );
  const button = container.querySelector("button");
  expect(button?.textContent).toBe("等待連線…");
  expect(button?.disabled).toBe(true);
  await act(async () => button?.click());
  expect(retry).not.toHaveBeenCalled();
});

test("a paused failure without a retry still explains the wait", async () => {
  await act(async () =>
    root.render(<ReadFailure error={new ApiError(503, "unavailable")} what="版本差異" paused />),
  );

  expect(container.querySelector('[role="alert"]')).not.toBeNull();
  expect(container.querySelector('[role="status"]')?.textContent).toBe(
    "等待連線以重新讀取版本差異；恢復連線後會繼續讀取。",
  );
  expect(container.querySelector("button")).toBeNull();
});

test("an idle failure keeps the original retry label and action", async () => {
  const retry = vi.fn();
  await act(async () =>
    root.render(
      <ReadFailure error={new ApiError(503, "unavailable")} what="執行紀錄" retry={retry} />,
    ),
  );

  const button = container.querySelector("button");
  expect(button?.textContent).toBe("再試一次");
  expect(button?.disabled).toBe(false);
  expect(container.querySelector('[role="status"]')).toBeNull();
  await act(async () => button?.click());
  expect(retry).toHaveBeenCalledTimes(1);
});

test("a paused state without an error does not render a failure message", async () => {
  await act(async () => root.render(<ReadFailure error={null} what="執行紀錄" paused />));

  expect(container.textContent).toBe("");
  expect(container.querySelector('[role="status"]')).toBeNull();
});

test("paused state does not replace session or sign-in handling", async () => {
  await act(async () =>
    root.render(<ReadFailure error={new ApiError(401, "unauthorized")} what="執行紀錄" paused />),
  );
  expect(container.textContent).not.toContain("等待連線以重新讀取");
  expect(container.querySelector('[role="alert"]')).toBeNull();

  await act(async () =>
    root.render(<ReadFailure error={new SessionNotReadyError()} what="執行紀錄" paused />),
  );
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(
    "這次操作尚未送出。請先確認頁首的登入狀態，再自行送出。",
  );
  expect(container.textContent).not.toContain("等待連線以重新讀取");
});

test("PageReadFailure forwards paused retry state", async () => {
  await act(async () =>
    root.render(
      <PageReadFailure
        heading="試跑"
        error={new ApiError(503, "unavailable")}
        what="執行紀錄"
        retry={() => undefined}
        paused
      />,
    ),
  );

  expect(container.querySelector('[role="status"]')?.textContent).toBe(
    "等待連線以重新讀取執行紀錄；恢復連線後會繼續讀取。",
  );
  expect(container.querySelector("button")?.textContent).toBe("等待連線…");
  expect(container.querySelector("button")?.disabled).toBe(true);
});

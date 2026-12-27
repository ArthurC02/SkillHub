import { StrictMode, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { queryKeys } from "../../../core/api/queryKeys";
import { ApiError } from "../../../core/api/client";
import { DEFAULT_WAIT_MS, pollUntil } from "../../../testing/poll";
import { ME, VERSION_DIFF } from "../../../testing/fixtures/platform";
import { VersionDiff } from "./VersionDiff";

const URL = "/skills/11111111-1111-1111-1111-111111111111/diff?from=v1&to=v2";
let container: HTMLDivElement;
let root: Root;
let client: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  onlineManager.setOnline(true);
  client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity, gcTime: Infinity, refetchOnReconnect: false },
    },
  });
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  client.clear();
  onlineManager.setOnline(true);
  container.remove();
  vi.unstubAllGlobals();
});

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function render(url = URL) {
  await act(async () => {
    root = createRoot(container);
    root.render(
      <StrictMode>
        <QueryClientProvider client={client}>
          <VersionDiff url={url} />
        </QueryClientProvider>
      </StrictMode>,
    );
  });
}

const text = () => container.textContent ?? "";
const waitFor = (done: () => boolean) => pollUntil(done, text, DEFAULT_WAIT_MS);
const retry = () => container.querySelector<HTMLButtonElement>("button");

test.each([
  ["added", "已新增"],
  ["removed", "已移除"],
  ["modified", "已修改"],
  ["unrecognized", "變更類型未知"],
  ["toString", "變更類型未知"],
])("file change %s is explained as %s", async (status, label) => {
  vi.stubGlobal("fetch", async () => response({ files: [{ path: "notes.md", status }] }));
  await render();
  await waitFor(() => text().includes("notes.md"));
  expect(text()).toContain(label);
  expect(text()).not.toContain(status);
  expect(text()).toContain("未提供逐行差異");
  expect(text()).not.toContain("二進位或過大");
});

test.each([VERSION_DIFF, { files: [] }])(
  "a failed diff can recover to %j without losing the retry position",
  async (result) => {
    let reads = 0;
    let finish!: (value: Response) => void;
    vi.stubGlobal("fetch", async () => {
      reads++;
      if (reads === 1) return response({ message: "temporary read failure" }, 503);
      return new Promise<Response>((resolve) => (finish = resolve));
    });
    await render();
    await waitFor(() => text().includes("暫時無法讀取版本差異"));
    expect(retry()).not.toBeNull();
    expect(reads).toBe(1);
    await act(async () => retry()!.click());
    await waitFor(() => reads === 2);
    expect(text()).toContain("載入版本差異中");
    const focus = container.querySelector('section[aria-label="版本差異"]');
    expect(document.activeElement).toBe(focus);
    await act(async () => finish(response({ message: "temporary read failure" }, 503)));
    await waitFor(() => retry()?.disabled === false);
    expect(text()).toContain("暫時無法讀取版本差異");
    expect(document.activeElement).toBe(focus);
    await act(async () => retry()!.click());
    await waitFor(() => reads === 3);
    await act(async () => finish(response(result)));
    await waitFor(() =>
      text().includes(result.files.length ? "SKILL.md" : "兩個版本的檔案內容相同"),
    );
    expect(document.activeElement).toBe(focus);
    expect(retry()).toBeNull();
    expect(reads).toBe(3);
    expect(text()).not.toContain("暫時無法讀取");
  },
);

test("a cached failed diff hides stale files and disables duplicate retries", async () => {
  const key = queryKeys.evaluation.versionDiff(URL);
  client.setQueryData(key, VERSION_DIFF);
  await client
    .fetchQuery({
      queryKey: key,
      staleTime: 0,
      queryFn: () => Promise.reject(new ApiError(503, "temporary read failure")),
    })
    .catch(() => undefined);
  let finish!: (value: Response) => void;
  let reads = 0;
  vi.stubGlobal("fetch", () => {
    reads++;
    return new Promise<Response>((resolve) => (finish = resolve));
  });
  await render();
  await waitFor(() => reads === 1);
  expect(text()).not.toContain("SKILL.md");
  expect(retry()).not.toBeNull();
  expect(retry()!.disabled).toBe(true);
  expect(retry()!.textContent).toBe("重新讀取中…");
  await act(async () => retry()!.click());
  expect(reads).toBe(1);
  await act(async () => finish(response(VERSION_DIFF)));
  await waitFor(() => text().includes("SKILL.md"));
});

test("a failed diff waits offline and resumes its explicit retry after reconnecting", async () => {
  let reads = 0;
  vi.stubGlobal("fetch", async () => {
    reads++;
    return reads === 1
      ? response({ message: "temporary read failure" }, 503)
      : response(VERSION_DIFF);
  });
  await render();
  await waitFor(() => text().includes("暫時無法讀取版本差異"));
  expect(retry()).not.toBeNull();
  await act(async () => onlineManager.setOnline(false));
  await act(async () => retry()!.click());
  await waitFor(() => text().includes("等待連線"));
  expect(document.activeElement).toBe(container.querySelector('section[aria-label="版本差異"]'));
  expect(reads).toBe(1);
  await act(async () => onlineManager.setOnline(true));
  await waitFor(() => text().includes("SKILL.md"));
  expect(reads).toBe(2);
  expect(text()).not.toContain("等待連線");
});

test("a cached diff error explains its paused retry while keeping stale files hidden", async () => {
  const key = queryKeys.evaluation.versionDiff(URL);
  client.setQueryData(key, VERSION_DIFF);
  await client
    .fetchQuery({
      queryKey: key,
      staleTime: 0,
      queryFn: () => Promise.reject(new ApiError(503, "temporary read failure")),
    })
    .catch(() => undefined);
  onlineManager.setOnline(false);
  const fetch = vi.fn(async () => response(VERSION_DIFF));
  vi.stubGlobal("fetch", fetch);
  await render();
  await pollUntil(
    () => client.getQueryState(key)?.fetchStatus === "paused",
    text,
    DEFAULT_WAIT_MS,
    {
      flushBeforeFirstCheck: true,
    },
  );
  expect(text()).toContain("等待連線以重新讀取版本差異");
  expect(text()).not.toContain("SKILL.md");
  expect(retry()).not.toBeNull();
  expect(retry()!.disabled).toBe(true);
  expect(retry()!.textContent).toBe("等待連線…");
  expect(fetch).not.toHaveBeenCalled();
  await act(async () => onlineManager.setOnline(true));
  await waitFor(() => text().includes("SKILL.md"));
  expect(fetch).toHaveBeenCalledTimes(1);
});

test.each([
  "https://example.com/diff",
  "//example.com/diff",
  "/\\example.com/diff",
  "javascript:alert(1)",
])("an unsafe diff location %s offers no retry and sends no request", async (url) => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  await render(url);
  expect(text()).toContain("暫時無法讀取版本差異");
  expect(retry()).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

test("an unauthenticated diff offers sign-in instead of retrying the protected read", async () => {
  vi.stubGlobal("fetch", async (input: string) =>
    response(
      String(input).endsWith("/me") ? ME : { error: "unauthorized" },
      String(input).endsWith("/me") ? 200 : 401,
    ),
  );
  await render();
  await waitFor(() => text().includes("版本差異需要登入"));
  expect(text()).not.toContain("再試一次");
});

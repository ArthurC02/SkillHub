import { StrictMode, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { onlineManager, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { queryClient } from "../../core/api/queryClient";
import { queryKeys } from "../../core/api/queryKeys";
import { DEFAULT_WAIT_MS, pollUntil } from "../../testing/poll";
import { RunCompare } from "./compare/RunCompare.page";
import {
  OTHER_RUN,
  RUN,
  RUNS,
  RUN_DETAIL,
  TEST_CASE,
  platformResponse,
} from "../../testing/fixtures/platform";

let container: HTMLDivElement;
let root: Root;
let search: { against?: string } = {};

vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ runId: RUN }),
  useSearch: () => search,
  useNavigate: () => () => Promise.resolve(),
  Link: ({ children }: { children?: unknown }) => children as never,
}));

beforeEach(() => {
  onlineManager.setOnline(true);
  queryClient.clear();
  search = {};
  container = document.createElement("div");
  document.body.appendChild(container);
  vi.stubGlobal("fetch", (input: string) => {
    const { body, status } = platformResponse(String(input));
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      }),
    );
  });
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container.remove();
  vi.unstubAllGlobals();
  onlineManager.setOnline(true);
});

function draw() {
  root.render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <RunCompare />
      </QueryClientProvider>
    </StrictMode>,
  );
}

const field = () => container.querySelector<HTMLInputElement>("#against")!;
const waitFor = (done: () => boolean) =>
  pollUntil(done, () => container.textContent, DEFAULT_WAIT_MS);

async function type(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), value);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
}

test("the 試跑紀錄 ID field starts from the run already named in the address", async () => {
  search = { against: OTHER_RUN };
  await act(async () => {
    root = createRoot(container);
    draw();
  });

  expect(field().value).toBe(OTHER_RUN);
});

test("a redraw with the same address keeps what the reader is typing", async () => {
  await act(async () => {
    root = createRoot(container);
    draw();
  });
  await type("half-typed");

  await act(async () => draw());

  expect(field().value).toBe("half-typed");
});

test("a new run in the address replaces what the reader had typed", async () => {
  await act(async () => {
    root = createRoot(container);
    draw();
  });
  await type("half-typed");

  search = { against: OTHER_RUN };
  await act(async () => draw());

  expect(field().value).toBe(OTHER_RUN);
});

test("a failed comparison gives a local next step instead of the server error", async () => {
  search = { against: OTHER_RUN };
  vi.stubGlobal("fetch", () =>
    Promise.resolve(
      new Response(JSON.stringify({ error: "database unavailable" }), {
        status: 422,
        headers: { "Content-Type": "application/json" },
      }),
    ),
  );
  await act(async () => {
    root = createRoot(container);
    draw();
  });
  for (
    let attempts = 0;
    attempts < 200 && !container.textContent?.includes("暫時無法讀取比較結果");
    attempts += 1
  ) {
    await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
  }

  expect(container.textContent).toContain("暫時無法讀取比較結果");
  expect(container.textContent).not.toContain("database unavailable");
});

test("an empty cached candidate list waits while offline and recovers when another run appears", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let recovered = false;
  const calls: Array<{ url: string; method: string }> = [];
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const url = String(input).replace(/^https?:\/\/[^/]+/, "");
    const method = init?.method ?? "GET";
    calls.push({ url, method });
    const request = new URL(url, "http://localhost");
    const response =
      request.pathname === `/runs/${RUN}`
        ? { body: RUN_DETAIL, status: 200 }
        : request.pathname === "/runs" && request.searchParams.get("test_case_id") === TEST_CASE
          ? {
              body: { runs: recovered ? RUNS.runs : RUNS.runs.slice(0, 1) },
              status: 200,
            }
          : platformResponse(url);
    return Promise.resolve(
      new Response(JSON.stringify(response.body), {
        status: response.status,
        headers: { "Content-Type": "application/json" },
      }),
    );
  });

  try {
    await act(async () => {
      root = createRoot(container);
      draw();
    });
    const key = queryKeys.runs.list(TEST_CASE);
    await waitFor(() => queryClient.getQueryState(key)?.status === "success");
    await waitFor(
      () => container.textContent?.includes("這個測試題目前只有這一次試跑紀錄") === true,
    );
    expect(container.textContent).toContain("這個測試題目前只有這一次試跑紀錄");
    await type("half-typed");
    const siblingReads = () =>
      calls.filter((call) => call.url.includes(`test_case_id=${TEST_CASE}`));
    const reads = siblingReads().length;

    await act(async () => onlineManager.setOnline(false));
    await act(async () => queryClient.refetchQueries({ queryKey: key, exact: true }));
    await waitFor(() => queryClient.getQueryState(key)?.fetchStatus === "paused");

    expect(queryClient.getQueryState(key)?.status).toBe("success");
    await waitFor(
      () =>
        container.textContent?.includes(
          "等待連線以讀取可比較的試跑紀錄；恢復連線後會繼續讀取。",
        ) === true,
    );
    expect(field().value).toBe("half-typed");
    expect(container.textContent).toContain(
      "等待連線以讀取可比較的試跑紀錄；恢復連線後會繼續讀取。",
    );
    expect(container.textContent).not.toContain("這個測試題目前只有這一次試跑紀錄");
    expect(siblingReads()).toHaveLength(reads);

    recovered = true;
    await act(async () => onlineManager.setOnline(true));
    await waitFor(
      () =>
        queryClient.getQueryState(key)?.status === "success" &&
        container.textContent?.includes(OTHER_RUN) === true &&
        !container.textContent?.includes("等待連線以讀取可比較的試跑紀錄"),
    );
    expect(field().value).toBe("half-typed");
    expect(siblingReads().length).toBeGreaterThan(reads);
    expect(calls.every((call) => call.method === "GET")).toBe(true);
  } finally {
    await act(async () => onlineManager.setOnline(true));
  }
});

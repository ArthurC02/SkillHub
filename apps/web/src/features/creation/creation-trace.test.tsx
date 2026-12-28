import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { CreationTrace } from "./create/components/CreationTrace";
import { pollUntil } from "../../testing/poll";
import type { CreationTracePage } from "./creation-trace.model";

let box: HTMLDivElement, root: Root, client: QueryClient;
beforeEach(() => {
  box = document.createElement("div");
  document.body.append(box);
  root = createRoot(box);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  box.remove();
  vi.unstubAllGlobals();
});
function page(after = 0, id = "s1"): CreationTracePage {
  const first = after === 0;
  return {
    session_id: id,
    revision: 102,
    state: "saved",
    total_events: 101,
    details_missing: 1,
    history_complete: false,
    next_after: first ? 100 : 102,
    has_more: first,
    events: Array.from({ length: first ? 100 : 1 }, (_, i) => ({
      revision: first ? i + 1 : 102,
      event_type: "attempt_settled",
      state: i === 0 ? null : "saved",
      occurred_at: "2026-11-10T00:00:00Z",
      ...(i === 0
        ? {}
        : {
            details: {
              schema_version: 1 as const,
              steps: 1,
              tool_calls: 0,
              known_cost_credits: 0,
              usage_unknown: true,
              model: {
                outcome: "clarification" as const,
                requested_tool: "" as const,
                duration_ms: null,
                cost_credits: null,
              },
            },
          }),
    })),
  };
}
const response = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));
const waitFor = (done: () => boolean) => pollUntil(done, () => box.textContent, 3000);
async function render(id = "s1", revision = 102) {
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <CreationTrace key={id} id={id} revision={revision} />
      </QueryClientProvider>,
    ),
  );
}
async function open() {
  await act(async () => {
    const details = box.querySelector("details")!;
    details.open = true;
    details.dispatchEvent(new Event("toggle"));
  });
}
async function click(text: string) {
  const button = [...box.querySelectorAll("button")].find((b) => b.textContent === text);
  expect(button).toBeDefined();
  await act(async () => button!.click());
}

test("creation trace reads only when expanded and paginates its own session without writes", async () => {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => {
      expect(init?.method ?? "GET").toBe("GET");
      calls.push(url);
      return response(page(Number(new URL(url, "http://localhost").searchParams.get("after"))));
    }),
  );
  await render();
  expect(calls).toEqual([]);
  await open();
  await waitFor(() => box.querySelectorAll("li").length === 100);
  expect(box.textContent).toContain("當時狀態未知");
  expect(box.textContent).toContain("未保留步驟細節");
  expect(box.textContent).toContain("歷史紀錄有缺口");
  expect(box.textContent).toContain("費用未確認");
  expect(box.querySelector("pre")?.textContent).toContain('"cost_credits": null');
  expect(box.querySelector("pre")?.textContent).toContain('"known_cost_credits": 0');
  await click("接續讀取步驟紀錄");
  await waitFor(() => box.querySelectorAll("li").length === 1);
  expect(box.textContent).toContain("第 102～102 次更新");
  expect(document.activeElement?.id).toBe("creation-trace-heading");
  expect(calls.at(-1)).toMatch(/creation-sessions\/s1\/trace\?after=100$/);
  await click("回到最早紀錄");
  await waitFor(() => box.querySelectorAll("li").length === 100);
});

test("an unreadable refresh removes old evidence, retries the same page and does not show private fields", async () => {
  let invalid = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(() => response(invalid ? { ...page(), key: "canary-secret" } : page())),
  );
  await render();
  await open();
  await waitFor(() => box.querySelectorAll("li").length === 100);
  invalid = true;
  await click("重新整理");
  await waitFor(() => !!box.querySelector('[role="alert"]'));
  expect(box.querySelectorAll("li")).toHaveLength(0);
  expect(box.textContent).not.toContain("canary-secret");
  expect(box.textContent).not.toContain("共 0 筆");
  invalid = false;
  await click("再試一次");
  await waitFor(() => box.querySelectorAll("li").length === 100);
});

test("switching session or advancing revision cannot reuse the previous evidence", async () => {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) => {
      calls.push(url);
      return response(
        url.includes("s2") ? { error: "private-server-text" } : page(),
        url.includes("s2") ? 404 : 200,
      );
    }),
  );
  await render();
  await open();
  await waitFor(() => box.querySelectorAll("li").length === 100);
  await render("s1", 103);
  await waitFor(() => !!box.querySelector('[role="alert"]'));
  expect(box.querySelectorAll("li")).toHaveLength(0);
  await render("s2");
  expect(box.querySelector("section")).toBeNull();
  await open();
  await waitFor(() => !!box.querySelector('[role="alert"]'));
  expect(box.querySelectorAll("li")).toHaveLength(0);
  expect(box.textContent).not.toContain("private-server-text");
  expect(calls.at(-1)).toMatch(/creation-sessions\/s2\/trace\?after=0$/);
});

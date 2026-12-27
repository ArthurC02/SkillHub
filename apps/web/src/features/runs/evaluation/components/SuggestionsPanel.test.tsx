import { StrictMode, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { onlineManager, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { queryClient } from "../../../../core/api/queryClient";
import { queryKeys } from "../../../../core/api/queryKeys";
import {
  ME,
  RUN,
  SKILL,
  SUGGESTIONS,
  TEST_CASE,
  platformResponse,
} from "../../../../testing/fixtures/platform";
import { DEFAULT_WAIT_MS, pollUntil } from "../../../../testing/poll";
import { SuggestionsPanel } from "./SuggestionsPanel";
import { SuggestionDiffView } from "./SuggestionDiffView";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    params,
    search,
    ...props
  }: {
    to: string;
    params?: Record<string, string>;
    search?: Record<string, string | undefined>;
  }) => {
    const path = Object.entries(params ?? {}).reduce(
      (value, [key, replacement]) => value.replace(`$${key}`, replacement),
      to,
    );
    const query = new URLSearchParams(
      Object.entries(search ?? {}).filter((entry): entry is [string, string] => Boolean(entry[1])),
    );
    return <a {...props} href={`${path}${query.size ? `?${query}` : ""}`} />;
  },
}));

let container: HTMLDivElement;
let root: Root | undefined;
let originalScroll: typeof HTMLElement.prototype.scrollIntoView | undefined;
let scrolled: HTMLElement[];

test.each([
  {
    name: "confirmed source",
    sourceStatus: 200,
    suggestionsStatus: 200,
    hasCase: true,
    applied: true,
    matches: true,
    links: 2,
  },
  {
    name: "missing TestCase",
    sourceStatus: 200,
    suggestionsStatus: 200,
    hasCase: false,
    applied: true,
    matches: true,
    links: 1,
  },
  {
    name: "cached unreadable source",
    sourceStatus: 503,
    suggestionsStatus: 200,
    hasCase: true,
    applied: true,
    matches: true,
    links: 0,
  },
  {
    name: "cached unreadable suggestions",
    sourceStatus: 200,
    suggestionsStatus: 503,
    hasCase: true,
    applied: true,
    matches: true,
    links: 0,
  },
  {
    name: "another evaluation",
    sourceStatus: 200,
    suggestionsStatus: 200,
    hasCase: true,
    applied: true,
    matches: false,
    links: 0,
  },
  {
    name: "unapplied suggestion",
    sourceStatus: 200,
    suggestionsStatus: 200,
    hasCase: true,
    applied: false,
    matches: true,
    links: 0,
  },
  {
    name: "missing Skill source",
    sourceStatus: 200,
    suggestionsStatus: 200,
    hasCase: true,
    hasSkill: false,
    applied: true,
    matches: true,
    links: 0,
  },
])(
  "persisted suggestion continuations respect $name",
  async ({ sourceStatus, suggestionsStatus, hasCase, hasSkill, applied, matches, links }) => {
    const versionId = "99999999-1111-4111-8111-111111111111";
    const source = {
      ...(platformResponse(`/runs/${RUN}`).body as object),
      skill_id: hasSkill === false ? "" : SKILL,
      test_case_id: hasCase ? TEST_CASE : undefined,
    };
    const suggestions = {
      ...SUGGESTIONS,
      evaluation_id: matches ? SUGGESTIONS.evaluation_id : "another-evaluation",
      suggestions: SUGGESTIONS.suggestions.map((item) => ({
        ...item,
        applied_skill_version_id: applied ? versionId : undefined,
      })),
    };
    const writes: string[] = [];
    queryClient.setQueryData(queryKeys.runs.detail(RUN), source);
    queryClient.setQueryData(queryKeys.evaluation.suggestions(RUN), suggestions);
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      if (init?.method && init.method !== "GET") writes.push(init.method);
      const path = new URL(String(input), "http://localhost").pathname;
      const status =
        path === `/runs/${RUN}`
          ? sourceStatus
          : path === `/runs/${RUN}/suggestions`
            ? suggestionsStatus
            : 200;
      const body =
        status !== 200
          ? { message: "temporary read failure" }
          : path === `/runs/${RUN}`
            ? source
            : path === `/runs/${RUN}/suggestions`
              ? suggestions
              : platformResponse(path).body;
      return new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    });
    await act(async () => {
      root = createRoot(container);
      root.render(
        <QueryClientProvider client={queryClient}>
          <SuggestionsPanel runId={RUN} evaluationId={SUGGESTIONS.evaluation_id} readable />
        </QueryClientProvider>,
      );
    });
    await pollUntil(
      () =>
        queryClient.getQueryState(queryKeys.runs.detail(RUN))?.fetchStatus === "idle" &&
        queryClient.getQueryState(queryKeys.evaluation.suggestions(RUN))?.fetchStatus === "idle",
      () => container.textContent,
      DEFAULT_WAIT_MS,
      { flushBeforeFirstCheck: true },
    );
    const actions = Array.from(container.querySelectorAll<HTMLAnchorElement>("a")).filter((link) =>
      ["開啟此建議套用後的版本", "以此版本重跑原測試題"].includes(link.textContent ?? ""),
    );
    expect(actions).toHaveLength(links);
    if (links) {
      expect(actions[0].textContent).toBe("開啟此建議套用後的版本");
      expect(actions[0].getAttribute("href")).toBe(`/skills/${SKILL}/versions/${versionId}`);
      for (const action of actions) expect(action.getAttribute("tabindex")).toBe("0");
      if (hasCase) {
        expect(actions[1].textContent).toBe("以此版本重跑原測試題");
        expect(actions[1].getAttribute("href")).toBe(
          `/skills/${SKILL}/test-cases/${TEST_CASE}/runs/new?version=${versionId}&against=${RUN}`,
        );
      } else expect(container.textContent).toContain("目前無法確認原測試題");
    }
    expect(writes).toEqual([]);
  },
);

beforeEach(() => {
  onlineManager.setOnline(true);
  scrolled = [];
  originalScroll = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = function () {
    scrolled.push(this);
  };
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  queryClient.clear();
  queryClient.setQueryData(queryKeys.me, ME);
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  await act(async () => onlineManager.setOnline(true));
  root = undefined;
  container.remove();
  queryClient.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  if (originalScroll) HTMLElement.prototype.scrollIntoView = originalScroll;
  else delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
});

test("a cached suggestions error explains its paused retry", async () => {
  let failing = false;
  const requests: { url: string; method: string }[] = [];
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    const method = init?.method ?? "GET";
    requests.push({ url: url.pathname + url.search, method });
    if (url.pathname === `/runs/${RUN}/suggestions` && failing)
      return new Response(JSON.stringify({ error: "temporary failure" }), { status: 503 });
    const result = platformResponse(url.pathname + url.search);
    return new Response(JSON.stringify(result.body), {
      status: result.status,
      headers: { "Content-Type": "application/json" },
    });
  });
  await act(async () => {
    root = createRoot(container);
    root.render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <SuggestionsPanel runId={RUN} evaluationId={SUGGESTIONS.evaluation_id} readable />
        </QueryClientProvider>
      </StrictMode>,
    );
  });
  await waitFor(() => container.textContent?.includes(SUGGESTIONS.suggestions[0].problem));
  const queryKey = queryKeys.evaluation.suggestions(RUN);
  failing = true;
  await act(async () => {
    await queryClient.invalidateQueries({ queryKey });
  });
  await waitFor(() => container.querySelector('[role="alert"]') !== null);
  const readCount = requests.filter((request) => request.url === `/runs/${RUN}/suggestions`).length;
  await act(async () => onlineManager.setOnline(false));
  await act(async () => {
    await queryClient.refetchQueries({ queryKey });
  });
  await waitFor(() =>
    container.textContent?.includes("等待連線以重新讀取改善建議；恢復連線後會繼續讀取。"),
  );
  expect(queryClient.getQueryState(queryKey)?.fetchStatus).toBe("paused");
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("暫時無法讀取改善建議");
  expect(requests.filter((request) => request.url === `/runs/${RUN}/suggestions`)).toHaveLength(
    readCount,
  );
  expect(requests.some((request) => request.method !== "GET")).toBe(false);

  failing = false;
  await act(async () => onlineManager.setOnline(true));
  await waitFor(() => container.textContent?.includes(SUGGESTIONS.suggestions[0].problem));
  expect(container.textContent).not.toContain("等待連線以重新讀取改善建議");
  expect(
    requests.filter((request) => request.url === `/runs/${RUN}/suggestions`).length,
  ).toBeGreaterThan(readCount);
});

test("a suggestion diff error explains its paused retry", async () => {
  let failing = false;
  const requests: { url: string; method: string }[] = [];
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    const method = init?.method ?? "GET";
    requests.push({ url: url.pathname + url.search, method });
    if (url.pathname === "/suggestions/s1/diff" && failing)
      return new Response(JSON.stringify({ error: "temporary failure" }), { status: 503 });
    if (url.pathname === "/suggestions/s1/diff")
      return new Response(
        JSON.stringify({ target_path: "SKILL.md", unified_diff: "-old\\n+new", applicable: true }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        },
      );
    const result = platformResponse(url.pathname + url.search);
    return new Response(JSON.stringify(result.body), {
      status: result.status,
      headers: { "Content-Type": "application/json" },
    });
  });
  await act(async () => {
    root = createRoot(container);
    root.render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <SuggestionDiffView suggestionId="s1" />
        </QueryClientProvider>
      </StrictMode>,
    );
  });
  await waitFor(() => container.querySelector("#suggestion-diff-s1 pre") !== null);
  const queryKey = queryKeys.evaluation.suggestionDiff("s1");
  failing = true;
  await act(async () => {
    await queryClient.invalidateQueries({ queryKey });
  });
  await waitFor(() => container.querySelector('[role="alert"]') !== null);
  const readCount = requests.filter((request) => request.url === "/suggestions/s1/diff").length;
  await act(async () => onlineManager.setOnline(false));
  await act(async () => {
    await queryClient.refetchQueries({ queryKey });
  });
  await waitFor(() =>
    container.textContent?.includes("等待連線以重新讀取差異；恢復連線後會繼續讀取。"),
  );
  expect(queryClient.getQueryState(queryKey)?.fetchStatus).toBe("paused");
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("暫時無法讀取差異");
  expect(requests.filter((request) => request.url === "/suggestions/s1/diff")).toHaveLength(
    readCount,
  );
  expect(requests.some((request) => request.method !== "GET")).toBe(false);

  failing = false;
  await act(async () => onlineManager.setOnline(true));
  await waitFor(() => container.querySelector("#suggestion-diff-s1 pre") !== null);
  expect(container.textContent).not.toContain("等待連線以重新讀取差異");
  expect(
    requests.filter((request) => request.url === "/suggestions/s1/diff").length,
  ).toBeGreaterThan(readCount);
});

test("a mismatched suggestion refresh waits while its query is paused", async () => {
  let currentEvaluation = false;
  const requests: { url: string; method: string }[] = [];
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    const method = init?.method ?? "GET";
    requests.push({ url: url.pathname + url.search, method });
    if (url.pathname === `/runs/${RUN}/suggestions`) {
      const body = {
        ...SUGGESTIONS,
        evaluation_id: currentEvaluation ? "eval-current" : "eval-stale",
      };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    const result = platformResponse(url.pathname + url.search);
    return new Response(JSON.stringify(result.body), {
      status: result.status,
      headers: { "Content-Type": "application/json" },
    });
  });
  await act(async () => {
    root = createRoot(container);
    root.render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <SuggestionsPanel runId={RUN} evaluationId="eval-current" readable />
        </QueryClientProvider>
      </StrictMode>,
    );
  });
  const mismatch =
    "取得的改善建議屬於另一份評估，不能作為這份判定的改善依據。可重新讀取，或回到目前的判定。";
  await waitFor(() => container.textContent?.includes(mismatch));
  const readCount = requests.filter((request) => request.url === `/runs/${RUN}/suggestions`).length;
  const retry = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent === "重新讀取改善建議",
  )!;
  await act(async () => onlineManager.setOnline(false));
  await act(async () => retry.click());
  await waitFor(() => retry.textContent === "等待連線…");
  expect(retry.disabled).toBe(true);
  expect(container.textContent).toContain(mismatch);
  expect(requests.filter((request) => request.url === `/runs/${RUN}/suggestions`)).toHaveLength(
    readCount,
  );
  expect(requests.some((request) => request.method !== "GET")).toBe(false);

  currentEvaluation = true;
  await act(async () => onlineManager.setOnline(true));
  await waitFor(() => container.textContent?.includes(SUGGESTIONS.suggestions[0].problem));
  expect(container.textContent).not.toContain(mismatch);
  expect(
    requests.filter((request) => request.url === `/runs/${RUN}/suggestions`).length,
  ).toBeGreaterThan(readCount);
});

const NEW_VERSION = "99999999-1111-4111-8111-111111111111";
const receipt = {
  skill_id: SKILL,
  version_id: NEW_VERSION,
  version_number: 3,
  content_hash: "sha256:cccc",
  duplicate: false,
  applied_suggestion_ids: ["s1"],
  rejected_suggestions: [],
};

const waitFor = (ready: () => boolean) =>
  pollUntil(ready, () => container.textContent, DEFAULT_WAIT_MS);

for (const hasTestCase of [true, false]) {
  for (const leavesForm of [false, true]) {
    test(`an applied ${hasTestCase ? "rerun" : "version"} continuation ${leavesForm ? "preserves another control" : "reveals each completed attempt"}`, async () => {
      const requests: { body: unknown; resolve: (response: Response) => void }[] = [];
      vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
        const url = new URL(String(input), "http://localhost");
        if (url.pathname.endsWith("/versions/from-suggestions"))
          return new Promise<Response>((resolve) => {
            requests.push({ body: JSON.parse(String(init?.body)), resolve });
          });
        const result = platformResponse(url.toString());
        const body =
          url.pathname === `/runs/${RUN}`
            ? { ...(result.body as object), ...(!hasTestCase ? { test_case_id: undefined } : {}) }
            : result.body;
        return Promise.resolve(
          new Response(JSON.stringify(body), {
            status: result.status,
            headers: { "Content-Type": "application/json" },
          }),
        );
      });
      await act(async () => {
        root = createRoot(container);
        root.render(
          <StrictMode>
            <QueryClientProvider client={queryClient}>
              <input aria-label="另一個草稿" defaultValue="保留這段文字" />
              <SuggestionsPanel runId={RUN} evaluationId={SUGGESTIONS.evaluation_id} readable />
            </QueryClientProvider>
          </StrictMode>,
        );
      });
      const apply = () =>
        Array.from(container.querySelectorAll("button")).find((button) =>
          button.textContent?.includes("以已接受的 1 項建議建立新版本"),
        )!;
      await waitFor(() => Boolean(apply()) && !apply().disabled);
      const input = container.querySelector("input")!;
      const expectedPath = hasTestCase
        ? `/skills/${SKILL}/test-cases/33333333-3333-3333-3333-333333333333/runs/new?version=${NEW_VERSION}&against=${RUN}`
        : `/skills/${SKILL}/versions/${NEW_VERSION}`;

      for (const attempt of [0, 1]) {
        await act(async () => {
          apply().focus();
          apply().click();
        });
        await waitFor(() => requests.length === attempt + 1);
        if (leavesForm) await act(async () => input.focus());
        await act(async () => {
          requests[attempt].resolve(
            new Response(JSON.stringify({ ...receipt, duplicate: attempt > 0 }), {
              status: 201,
              headers: { "Content-Type": "application/json" },
            }),
          );
        });
        await waitFor(() => !apply().disabled && container.textContent!.includes("已建立新版本"));
        const continuation = container.querySelector<HTMLAnchorElement>(
          `a[href="${expectedPath}"]`,
        )!;
        expect(continuation).not.toBeNull();
        expect(container.querySelectorAll(`a[href="${expectedPath}"]`)).toHaveLength(1);
        expect(document.activeElement).toBe(leavesForm ? input : continuation);
        expect(scrolled).toHaveLength(leavesForm ? 0 : attempt + 1);
        if (!leavesForm) expect(scrolled.at(-1)).toBe(continuation);
        expect(input.value).toBe("保留這段文字");
      }
      expect(requests.map((request) => request.body)).toEqual([
        { evaluation_id: "eval-2", suggestion_ids: ["s1"] },
        { evaluation_id: "eval-2", suggestion_ids: ["s1"] },
      ]);
    });
  }
}

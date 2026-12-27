import { StrictMode, act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { queryClient } from "../../core/api/queryClient";
import { FeatureAvailabilityProvider } from "../../shared/FeatureAvailabilityProvider";
import { Activity } from "./Activity.page";
import { pollUntil } from "../../testing/poll";

const flags = vi.hoisted(() => ({ creation: false, generate: false }));

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    params,
    search,
    className,
    children,
    tabIndex,
  }: {
    to: string;
    params?: Record<string, string>;
    search?: Record<string, string>;
    className?: string;
    children: unknown;
    tabIndex?: number;
  }) => {
    const path = Object.entries(params ?? {}).reduce(
      (value, [key, parameter]) => value.replace(`$${key}`, parameter),
      to,
    );
    const query = new URLSearchParams(search).toString();
    return (
      <a className={className} href={query ? `${path}?${query}` : path} tabIndex={tabIndex}>
        {children as never}
      </a>
    );
  },
}));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  queryClient.clear();
  flags.creation = false;
  flags.generate = false;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  await act(async () => queryClient.cancelQueries());
  container.remove();
  vi.unstubAllGlobals();
});

function json(body: unknown, status = 200) {
  return Promise.resolve(
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }),
  );
}

async function render(node: ReactNode, settled: () => boolean) {
  await act(async () => {
    root = createRoot(container);
    root.render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <FeatureAvailabilityProvider creation={flags.creation && flags.generate}>
            {node}
          </FeatureAvailabilityProvider>
        </QueryClientProvider>
      </StrictMode>,
    );
  });
  await waitFor(settled);
}

const item = (
  kind: string,
  sourceId: string,
  classification: string,
  continuation: Record<string, string>,
) => ({
  kind,
  source_id: sourceId,
  summary: `${kind} ${sourceId}`,
  classification,
  status: { value: "owner_status", label: `狀態 ${sourceId}`, note: "" },
  activity_at: "2026-09-30T08:00:00Z",
  continuation,
});

test("activity groups owner facts and keeps every continuation in its product context", async () => {
  flags.creation = true;
  flags.generate = true;
  vi.stubGlobal("fetch", () =>
    json({
      complete: true,
      sources: ["run", "evaluation", "creation", "packaging", "publishing"],
      next_cursor: "next-page",
      items: [
        {
          ...item("run", "11111111-1111-4111-8111-111111111111", "needs_attention", {
            kind: "run",
            run_id: "11111111-1111-4111-8111-111111111111",
          }),
          context: {
            skill_id: "44444444-4444-4444-8444-444444444444",
            skill_name: "PDF Summariser",
            skill_version_id: "55555555-5555-4555-8555-555555555555",
            test_case_id: "66666666-6666-4666-8666-666666666666",
          },
        },
        item("creation_session", "22222222-2222-4222-8222-222222222222", "in_progress", {
          kind: "creation_session",
          session_id: "22222222-2222-4222-8222-222222222222",
        }),
        item("packaging_artifact", "33333333-3333-4333-8333-333333333333", "recent", {
          kind: "packaging_artifact",
          artifact_id: "33333333-3333-4333-8333-333333333333",
        }),
        item("skill_publication", "publication-1", "recent", {
          kind: "skill_publication",
          publisher: "arthur",
          publication_name: "summariser",
        }),
      ],
    }),
  );

  await render(<Activity />, () => (container.textContent ?? "").includes("publication-1"));

  expect(container.textContent).toContain("需要你處理");
  expect(container.textContent).toContain("平台處理中");
  expect(container.textContent).toContain("最近完成");
  expect(container.textContent).toContain("完整來源5 / 5");
  expect(container.textContent).toContain("本頁需要處理1");
  expect(container.textContent).toContain("本頁進行中1");
  expect(container.textContent).toContain("尚有更多活動");
  expect(
    container.querySelector('a[href="/skills/44444444-4444-4444-8444-444444444444"]')?.textContent,
  ).toBe("PDF Summariser");
  expect(
    container.querySelector(
      'a[href="/skills/44444444-4444-4444-8444-444444444444/versions/55555555-5555-4555-8555-555555555555"]',
    )?.textContent,
  ).toBe("精確版本");
  expect(
    container.querySelector(
      'a[href="/lab/test-cases/66666666-6666-4666-8666-666666666666?version=55555555-5555-4555-8555-555555555555"]',
    )?.textContent,
  ).toBe("測試題");
  expect(
    container.querySelector('a[href="/runs/11111111-1111-4111-8111-111111111111"]')?.textContent,
  ).toBe("查看試跑紀錄");
  expect(
    container.querySelector(
      'a[href="/workspace/creations?session=22222222-2222-4222-8222-222222222222"]',
    )?.textContent,
  ).toBe("繼續創作");
  expect(
    container
      .querySelector('a[href="/workspace/creations?session=22222222-2222-4222-8222-222222222222"]')
      ?.getAttribute("tabindex"),
  ).toBe("0");
  expect(
    container.querySelector(
      'a[href="/workspace/downloads?artifact=33333333-3333-4333-8333-333333333333"]',
    )?.textContent,
  ).toBe("查看套件");
  expect(
    container.querySelector('a[href="/workspace/downloads?publication=arthur%2Fsummariser"]')
      ?.textContent,
  ).toBe("查看發佈");
  const activityRows = Array.from(container.querySelectorAll(".activity-list > li"));
  expect(activityRows.map((row) => row.getAttribute("data-classification"))).toEqual([
    "needs_attention",
    "in_progress",
    "recent",
    "recent",
  ]);
  expect(
    activityRows.map((row) => row.querySelector(".activity-rail")?.getAttribute("aria-hidden")),
  ).toEqual(["true", "true", "true", "true"]);
});

test("activity hides the Studio continuation when the shell has not granted access", async () => {
  vi.stubGlobal("fetch", () =>
    json({
      complete: true,
      sources: ["run", "evaluation", "creation", "packaging", "publishing"],
      items: [
        item("creation_session", "22222222-2222-4222-8222-222222222222", "needs_attention", {
          kind: "creation_session",
          session_id: "22222222-2222-4222-8222-222222222222",
        }),
      ],
    }),
  );

  await render(<Activity />, () => (container.textContent ?? "").includes("Studio 目前未開放"));

  expect(container.querySelector('a[href^="/workspace/creations"]')).toBeNull();
  expect(container.textContent).not.toContain("繼續創作");
});

test("activity shows a source-specific incomplete state without rendering partial items", async () => {
  vi.stubGlobal("fetch", () =>
    json(
      {
        complete: false,
        unavailable_sources: ["evaluation", "publishing"],
        error: "internal owner details",
      },
      503,
    ),
  );

  await render(<Activity />, () => (container.textContent ?? "").includes("沒有顯示部分結果"));

  expect(container.textContent).toContain("Evaluation、Publishing");
  expect(container.textContent).not.toContain("internal owner details");
  expect(container.querySelector(".activity-list")).toBeNull();
});

test.each([
  ["missing target", { kind: "run" }],
  ["invalid target", { kind: "run", run_id: "invalid-id" }],
  ["unsupported target kind", { kind: "future_continuation" }],
])(
  "activity keeps an unknown item with %s visible without inventing a continuation",
  async (_name, continuation) => {
    vi.stubGlobal("fetch", () =>
      json({
        complete: true,
        sources: ["run", "evaluation", "creation", "packaging", "publishing"],
        items: [item("future_kind", "future-1", "neutral", continuation)],
      }),
    );

    await render(<Activity />, () => (container.textContent ?? "").includes("future-1"));

    expect(container.textContent).toContain("其他活動");
    expect(container.textContent).toContain("目前沒有可用的續作入口");
    expect(container.querySelector(".activity-list a")).toBeNull();
  },
);

function waitFor(done: () => boolean) {
  return pollUntil(done, () => container.textContent, 2000);
}

import { StrictMode, act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { queryClient } from "../core/api/queryClient";
import { AuthControls } from "./shell/AuthControls";
import { ImportSkill } from "../features/creation/import/ImportSkill.page";
import { CancelRunControl } from "../features/runs/trace/components/CancelRunControl";
import {
  ME as SESSION,
  IMPORT_LIMITS,
  RUN,
  RUN_DETAIL,
  platformResponse,
} from "../testing/fixtures/platform";
import { queryKeys } from "../core/api/queryKeys";
import { DEFAULT_WAIT_MS, pollUntil } from "../testing/poll";

let container: HTMLDivElement;
let root: Root;

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    params,
    children,
  }: {
    to: string;
    params?: Record<string, string>;
    children: unknown;
  }) => (
    <a
      href={Object.entries(params ?? {}).reduce(
        (path, [key, value]) => path.replace(`$${key}`, value),
        to,
      )}
    >
      {children as never}
    </a>
  ),
  useParams: () => ({ runId: "run-1" }),
}));

beforeEach(() => {
  queryClient.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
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
        <QueryClientProvider client={queryClient}>{node}</QueryClientProvider>
      </StrictMode>,
    );
  });
  await pollUntil(settled, () => container.textContent, 2000);
}

test("anonymous visitors get a working GitHub login entry", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => json({ error: "no session" }, 401)),
  );
  await render(<AuthControls />, () => container.querySelector("a") !== null);

  const login = new URL(container.querySelector("a")!.href);
  expect(login.pathname).toBe("/auth/github/login");
  expect(login.searchParams.get("return_to")).toBe(
    window.location.pathname + window.location.search + window.location.hash,
  );
});

test("signed-in users can end the session and clear cached workspace data", async () => {
  let signedIn = true;
  const fetchMock = vi.fn((_url: string | URL | Request, init?: RequestInit) => {
    if (init?.method === "POST") {
      signedIn = false;
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    return signedIn
      ? json({
          ...SESSION,
          display_name: "Ada",
          email: "ada@example.com",
        })
      : json({ error: "no session" }, 401);
  });
  vi.stubGlobal("fetch", fetchMock);
  queryClient.setQueryData(["private", "sentinel"], { secret: true });
  await render(<AuthControls />, () => container.textContent?.includes("登出") ?? false);

  await act(async () => container.querySelector<HTMLButtonElement>("button")!.click());
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));

  expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(true);
  expect(queryClient.getQueryData(["private", "sentinel"])).toBeUndefined();
});

test("URL import sends the source and links the imported version", async () => {
  const fetchMock = vi.fn((url: string | URL | Request, init?: RequestInit) => {
    if (String(url).endsWith("/me")) return json(platformResponse("/me").body);
    if (String(url).endsWith("/skills/import/limits")) return json(IMPORT_LIMITS);
    return json(
      {
        shape: "skill",
        skills: [
          {
            path: "",
            skill_id: "11111111-1111-4111-8111-111111111111",
            version_id: "22222222-2222-4222-8222-222222222222",
            version_number: 2,
            content_hash: "abc",
            duplicate: false,
            findings: { errors: [], warnings: [], infos: [] },
          },
        ],
        refused: [],
        excluded_components: [],
      },
      init?.method === "POST" ? 201 : 200,
    );
  });
  vi.stubGlobal("fetch", fetchMock);
  await render(
    <ImportSkill />,
    () =>
      container.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled === false &&
      queryClient.getQueryState(queryKeys.me)?.status === "success",
  );

  const input = container.querySelector<HTMLInputElement>("#skill-import-url")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
      input,
      "https://github.com/example/skill",
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    container
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await pollUntil(
    () =>
      container.querySelector(
        'a[href="/skills/11111111-1111-4111-8111-111111111111/versions/22222222-2222-4222-8222-222222222222"]',
      ) !== null,
    () => container.textContent,
    DEFAULT_WAIT_MS,
  );

  const [, init] = fetchMock.mock.calls.at(-1)!;
  expect(init?.method).toBe("POST");
  expect(init?.body).toBe(JSON.stringify({ url: "https://github.com/example/skill" }));
  expect(
    container.querySelector(
      'a[href="/skills/11111111-1111-4111-8111-111111111111/versions/22222222-2222-4222-8222-222222222222"]',
    ),
  ).not.toBeNull();
});

test("cancellation confirmation keeps focus and explains its scope before any request", async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  await render(
    <>
      <button id="other-action" autoFocus type="button">
        其他操作
      </button>
      <CancelRunControl runId={RUN} status="running" />
    </>,
    () => container.querySelectorAll("button").length === 2,
  );
  expect(document.activeElement).toBe(container.querySelector("#other-action"));
  const button = (label: string) =>
    Array.from(container.querySelectorAll("button")).find((b) => b.textContent === label)!;
  const ask = button("取消這次試跑");
  await act(async () => {
    ask.focus();
    ask.click();
  });
  const confirm = button("確認取消");
  expect(document.activeElement).toBe(confirm);
  const scopeId = confirm.getAttribute("aria-describedby");
  expect(scopeId).toBeTruthy();
  const scope = document.getElementById(scopeId!);
  expect(scope?.textContent).toBe("已開始的 Sandbox 仍要等平台完成停止與清理。");
  expect(scope!.compareDocumentPosition(confirm) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(fetchMock).not.toHaveBeenCalled();
  await act(async () => button("返回").click());
  expect(button("確認取消")).toBeUndefined();
  expect(document.activeElement).toBe(button("取消這次試跑"));
  expect(fetchMock).not.toHaveBeenCalled();
});

test("a running trial requires confirmation and shows the accepted cancellation receipt", async () => {
  const fetchMock = vi.fn((_url: string | URL | Request, _init?: RequestInit) =>
    json(
      {
        ...RUN_DETAIL,
        status: "running",
        note: "已送出取消要求；在工作負載真的停下來之前，這個 Run 會維持目前的狀態。",
      },
      202,
    ),
  );
  vi.stubGlobal("fetch", fetchMock);
  await render(<CancelRunControl runId={RUN} status="running" />, () =>
    Boolean(container.querySelector("button")),
  );

  await act(async () => container.querySelector<HTMLButtonElement>("button")!.click());
  const confirm = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent === "確認取消",
  );
  expect(confirm).toBeDefined();
  expect(fetchMock).not.toHaveBeenCalled();
  await act(async () => confirm!.click());
  await pollUntil(
    () => (container.textContent ?? "").includes("已送出取消要求；在工作負載真的停下來之前"),
    () => container.textContent,
    DEFAULT_WAIT_MS,
  );

  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(String(fetchMock.mock.calls[0][0])).toBe(`/runs/${RUN}/cancel`);
  expect(fetchMock.mock.calls[0][1]?.method).toBe("POST");
  expect(container.querySelector("button")).toBeNull();
});

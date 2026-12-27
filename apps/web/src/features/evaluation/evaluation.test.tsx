import { StrictMode, act, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { onlineManager, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { queryClient } from "../../core/api/queryClient";
import { DEFAULT_WAIT_MS, pollUntil } from "../../testing/poll";
import {
  ME,
  CHECK_KINDS,
  PLATFORM_GRADER,
  WORKSPACE_GRADER,
} from "../../testing/fixtures/platform";
import { LazyCheckEditor as CheckEditor } from "./components/LazyCheckEditor";
import { GraderManager } from "./components/GraderManager";
import type { CheckNode } from "./check.model";
import { useCheckReady } from "./evaluation.service";
import { queryKeys } from "../../core/api/queryKeys";

vi.mock("./components/CheckFlow", () => ({ CheckFlow: () => null }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children?: ReactNode; to: string }) => <a data-to={to}>{children}</a>,
}));

let container: HTMLDivElement;
let root: Root;
let calls: { url: string; method: string; body?: string }[];
let refusal: { status: number; error: string } | undefined;

function json(body: unknown, status = 200) {
  return Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  );
}

beforeEach(() => {
  queryClient.clear();
  onlineManager.setOnline(true);
  calls = [];
  refusal = undefined;
  container = document.createElement("div");
  document.body.appendChild(container);
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const url = String(input).replace(/^https?:\/\/[^/]+/, "");
    const method = init?.method ?? "GET";
    calls.push({ url, method, body: init?.body as string | undefined });
    if (method === "POST")
      return refusal ? json({ error: refusal.error }, refusal.status) : json(WORKSPACE_GRADER, 201);
    if (url === "/me") return json({ ...ME, operator: true });
    if (url === "/evaluation/check-kinds") return json(CHECK_KINDS);
    if (url === "/evaluation/graders")
      return json({ graders: [PLATFORM_GRADER, WORKSPACE_GRADER] });
    if (url === "/admin/evaluation/graders") return json({ graders: [PLATFORM_GRADER] });
    return json({ error: "not stubbed" }, 404);
  });
});

afterEach(async () => {
  await act(async () => root?.unmount());
  await act(async () => onlineManager.setOnline(true));
  container.remove();
  vi.unstubAllGlobals();
});

async function renderNode(node: ReactNode) {
  await act(async () => {
    root = createRoot(container);
    root.render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>{node}</QueryClientProvider>
      </StrictMode>,
    );
  });
}

function waitFor(done: () => boolean) {
  return pollUntil(done, () => container.textContent, DEFAULT_WAIT_MS);
}

function button(label: string): HTMLButtonElement {
  const found = Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent === label,
  );
  if (!found) throw new Error(`no ${label} button; DOM was:\n${container.textContent}`);
  return found;
}

function field<T extends HTMLElement>(selector: string): T {
  const found = container.querySelector<T>(selector);
  if (!found) throw new Error(`no ${selector}; DOM was:\n${container.textContent}`);
  return found;
}

function setValue(
  input: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  value: string,
) {
  const proto =
    input instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : input instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(input, value);
  input.dispatchEvent(
    new Event(input instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }),
  );
}

let latest: CheckNode | null;

function Harness({ initial }: { initial: CheckNode | null }) {
  const [value, setTree] = useState(initial);
  return (
    <CheckEditor
      value={value}
      onChange={(next) => {
        latest = next;
        setTree(next);
      }}
    />
  );
}

async function renderEditor(initial: CheckNode | null = null) {
  latest = initial;
  await renderNode(<Harness initial={initial} />);
  await waitFor(() => container.querySelector("[data-loading]") === null);
}

function ReadyEditor() {
  const [value, setValue] = useState<CheckNode | null>({
    kind: "contains_values",
    values: ["preserved value"],
  });
  const ready = useCheckReady(value);
  return (
    <>
      <output data-check-ready>{String(ready)}</output>
      <CheckEditor value={value} onChange={setValue} />
    </>
  );
}

function ValidatedEditor({ initial }: { initial: CheckNode }) {
  const [value, setValue] = useState<CheckNode | null>(initial);
  const ready = useCheckReady(value);
  return (
    <>
      <button disabled={!ready}>送出檢查</button>
      <output data-draft>{JSON.stringify(value)}</output>
      <CheckEditor value={value} onChange={setValue} />
    </>
  );
}

test("starting and clearing a check retain focus in its work area", async () => {
  await renderEditor();
  await act(async () => {
    button("開始設計").focus();
    button("開始設計").click();
  });
  await waitFor(() => container.querySelector(".check-editor-node") !== null);
  const area = field('[aria-label="檢查方式與設計"]');
  expect(area.contains(document.activeElement)).toBe(true);
  await act(async () => {
    button("拿掉整個檢查").focus();
    button("拿掉整個檢查").click();
  });
  await waitFor(() => container.querySelector("#check-editor-root") !== null);
  expect(area.contains(document.activeElement)).toBe(true);
});

test("adding and removing a child focus the selected node editor", async () => {
  await renderEditor({ kind: "sequence", children: [] });
  await act(async () => setValue(field("#check-node-0-add"), "contains_values"));
  await act(async () => {
    button("加入").focus();
    button("加入").click();
  });
  await waitFor(() => container.querySelector("#check-node-0-0-value-0") !== null);
  expect(document.activeElement).toBe(field(".check-editor-node"));
  await act(async () => {
    button("刪除這個節點與它底下的節點").focus();
    button("刪除這個節點與它底下的節點").click();
  });
  await waitFor(() => container.querySelector("#check-node-0-add") !== null);
  expect(document.activeElement).toBe(field(".check-editor-node"));
  expect(latest).toEqual({ kind: "sequence", children: [] });
});

test("selected node headings and length errors avoid repeating full value content", async () => {
  const values = ["a".repeat(201), "b".repeat(202)];
  await renderNode(<ValidatedEditor initial={{ kind: "contains_values", values }} />);
  await waitFor(() => container.querySelector("#check-node-0-value-1") !== null);
  expect(field("#check-node-0-heading").textContent).toBe("選取的節點：回答提到指定的值");
  expect(field<HTMLInputElement>("#check-node-0-value-0").value).toBe(values[0]);
  expect(field<HTMLInputElement>("#check-node-0-value-1").value).toBe(values[1]);
  const text = field(".check-editor-node").textContent!;
  expect(text.split("值最多 200 個字，目前 201 個字。")).toHaveLength(2);
  expect(text.split("值最多 200 個字，目前 202 個字。")).toHaveLength(2);
  expect(button("送出檢查").disabled).toBe(true);
});

for (const character of ["a", "😀"]) {
  for (const count of [199, 200, 201]) {
    test(`check input preserves ${count} ${character} characters and explains its limit`, async () => {
      await renderNode(<ValidatedEditor initial={{ kind: "contains_values", values: ["資料"] }} />);
      await waitFor(() => container.querySelector("#check-node-0-value-0") !== null);
      const input = field<HTMLInputElement>("#check-node-0-value-0");
      const value = character.repeat(count);
      await act(async () => setValue(input, value));
      expect(input.value).toBe(value);
      expect(input.hasAttribute("maxlength")).toBe(false);
      expect(input.getAttribute("aria-invalid")).toBe(String(count === 201));
      const description = input.getAttribute("aria-describedby");
      expect(description).toBeTruthy();
      expect(field(`#${description}`).textContent).toContain(
        count === 201 ? "值最多 200 個字，目前 201 個字。" : "最多 200 個字",
      );
      expect(button("送出檢查").disabled).toBe(count === 201);
      expect(JSON.parse(field("[data-draft]").textContent!).values).toEqual([value]);
    });
  }
}

for (const value of ["0", "1", "0.5"]) {
  test(`fan-out input exposes the integer validity of ${value} before submission`, async () => {
    await renderNode(
      <ValidatedEditor
        initial={{ kind: "each", values: ["資料"], children: [{ kind: "judge" }] }}
      />,
    );
    await waitFor(() => container.querySelector("#check-node-0-at-least") !== null);
    const input = field<HTMLInputElement>("#check-node-0-at-least");
    await act(async () => setValue(input, value));
    expect(input.value).toBe(value);
    expect(input.getAttribute("aria-invalid")).toBe(String(value === "0.5"));
    expect(button("送出檢查").disabled).toBe(value === "0.5");
    if (value === "0.5") {
      const description = input.getAttribute("aria-describedby");
      expect(description).toBeTruthy();
      expect(field(`#${description}`).textContent).toContain("至少通過數必須是整數");
    }
  });
}

test("a failed check-kind refresh cannot approve a cached design and retry preserves its values", async () => {
  await renderNode(<ReadyEditor />);
  await waitFor(() => container.querySelector("[data-check-ready]")?.textContent === "true");
  await waitFor(
    () =>
      container.querySelector<HTMLInputElement>('[id$="-value-0"]')?.value === "preserved value",
  );
  const previousFetch = globalThis.fetch;
  let failing = true;
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    if (String(input).endsWith("/evaluation/check-kinds") && failing)
      return json({ error: "service unavailable" }, 503);
    return previousFetch(input, init);
  });
  await act(async () => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.checks.kinds });
  });
  await waitFor(() => container.querySelector('[role="alert"]') !== null);
  await waitFor(() => container.querySelector("[data-check-ready]")?.textContent === "false");
  expect(container.querySelector("[data-check-ready]")?.textContent).toBe("false");
  expect(container.querySelector(".check-editor")).toBeNull();
  failing = false;
  await act(async () => button("再試一次").click());
  await waitFor(() => container.querySelector(".check-editor") !== null);
  await waitFor(() => container.querySelector("[data-check-ready]")?.textContent === "true");
  expect(container.querySelector<HTMLInputElement>('[id$="-value-0"]')?.value).toBe(
    "preserved value",
  );
  expect(container.querySelector("[data-check-ready]")?.textContent).toBe("true");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("檢查方式與設計");
});

test("a failed grader refresh hides stale names without replacing the selected immutable version", async () => {
  await renderEditor({ kind: "prompt_grader", values: [WORKSPACE_GRADER.version_id] });
  await waitFor(() => container.textContent!.includes("語氣 v2"));
  const previousFetch = globalThis.fetch;
  let failing = true;
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    if (String(input).endsWith("/evaluation/graders") && failing)
      return json({ error: "service unavailable" }, 503);
    return previousFetch(input, init);
  });
  await act(async () => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.checks.graders("workspace") });
  });
  await waitFor(() => container.querySelector('[role="alert"]') !== null);
  const picker = container.querySelector<HTMLSelectElement>('[id$="-grader"]')!;
  expect(picker.disabled).toBe(true);
  expect(picker.value).toBe(WORKSPACE_GRADER.version_id);
  expect(container.textContent).not.toContain("語氣 v2");
  expect(
    container.querySelector(`#${picker.getAttribute("aria-describedby")}`)?.textContent,
  ).toContain("暫時無法讀取評分器");
  failing = false;
  await act(async () => button("再試一次").click());
  await waitFor(() => !picker.disabled);
  expect(picker.value).toBe(WORKSPACE_GRADER.version_id);
  expect(container.textContent).toContain("語氣 v2");
});

test("a cached check-kind error explains its paused retry", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  await renderNode(<ReadyEditor />);
  await waitFor(() => container.querySelector("[data-check-ready]")?.textContent === "true");
  let failing = false;
  const previousFetch = globalThis.fetch;
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    if (String(input).endsWith("/evaluation/check-kinds") && failing)
      return json({ error: "service unavailable" }, 503);
    return previousFetch(input, init);
  });
  failing = true;
  await act(async () => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.checks.kinds });
  });
  await waitFor(() => container.querySelector('[role="alert"]') !== null);
  expect(container.querySelector(".check-editor")).toBeNull();
  const readsBeforePause = calls.filter((call) => call.url === "/evaluation/check-kinds").length;
  await act(async () => onlineManager.setOnline(false));
  await act(async () => {
    await queryClient.refetchQueries({ queryKey: queryKeys.checks.kinds });
  });
  await waitFor(
    () =>
      container.textContent?.includes("等待連線以重新讀取檢查方式；恢復連線後會繼續讀取。") ??
      false,
  );
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    "暫時無法讀取檢查方式。",
  );
  expect(calls.filter((call) => call.url === "/evaluation/check-kinds")).toHaveLength(
    readsBeforePause,
  );
  expect(calls.some((call) => call.method === "POST")).toBe(false);

  failing = false;
  await act(async () => onlineManager.setOnline(true));
  await waitFor(() => container.querySelector(".check-editor") !== null);
  await waitFor(() => !container.textContent!.includes("等待連線以重新讀取檢查方式"));
  expect(calls.filter((call) => call.url === "/evaluation/check-kinds").length).toBeGreaterThan(
    readsBeforePause,
  );
});

test("a cached grader error explains its paused retry", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  await renderEditor({ kind: "prompt_grader", values: [WORKSPACE_GRADER.version_id] });
  await waitFor(() => container.textContent!.includes(WORKSPACE_GRADER.name));
  let failing = false;
  const previousFetch = globalThis.fetch;
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    if (String(input).endsWith("/evaluation/graders") && failing)
      return json({ error: "service unavailable" }, 503);
    return previousFetch(input, init);
  });
  failing = true;
  await act(async () => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.checks.graders("workspace") });
  });
  await waitFor(() => container.querySelector('[role="alert"]') !== null);
  const picker = container.querySelector<HTMLSelectElement>('[id$="-grader"]')!;
  expect(picker.disabled).toBe(true);
  expect(picker.value).toBe(WORKSPACE_GRADER.version_id);
  const readsBeforePause = calls.filter((call) => call.url === "/evaluation/graders").length;
  await act(async () => onlineManager.setOnline(false));
  await act(async () => {
    await queryClient.refetchQueries({ queryKey: queryKeys.checks.graders("workspace") });
  });
  await waitFor(
    () =>
      container.textContent?.includes("等待連線以重新讀取評分器；恢復連線後會繼續讀取。") ?? false,
  );
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("暫時無法讀取評分器");
  expect(calls.filter((call) => call.url === "/evaluation/graders")).toHaveLength(readsBeforePause);
  expect(calls.some((call) => call.method === "POST")).toBe(false);

  failing = false;
  await act(async () => onlineManager.setOnline(true));
  await waitFor(() => !picker.disabled);
  await waitFor(() => !container.textContent!.includes("等待連線以重新讀取評分器"));
  expect(picker.value).toBe(WORKSPACE_GRADER.version_id);
  expect(calls.filter((call) => call.url === "/evaluation/graders").length).toBeGreaterThan(
    readsBeforePause,
  );
});

test("an empty composite is flagged, and a child added to it becomes the selected node", async () => {
  await renderEditor();
  await act(async () => setValue(field("#check-editor-root"), "sequence"));
  await act(async () => button("開始設計").click());
  await waitFor(() => container.textContent!.includes("要 1 到 50 個子節點"));

  expect(latest).toEqual({ kind: "sequence", children: [] });
  expect(container.textContent).toContain("要 1 到 50 個子節點，現在 0 個");

  await act(async () => setValue(field("#check-node-0-add"), "judge"));
  await act(async () => button("加入").click());

  expect(latest).toEqual({ kind: "sequence", children: [{ kind: "judge" }] });
  expect(field("#check-node-0-0-heading").textContent).toBe("選取的節點：評審判定");
  expect(container.textContent).not.toContain("要 1 到 50 個子節點");
});

test("the graders are asked for only once a check is being designed", async () => {
  await renderEditor();
  expect(calls.map((c) => c.url)).not.toContain("/evaluation/graders");

  await act(async () => setValue(field("#check-editor-root"), "judge"));
  await act(async () => button("開始設計").click());
  await waitFor(() => calls.some((c) => c.url === "/evaluation/graders"));
});

test("a prompt grader picks a version from both the platform's and the workspace's graders", async () => {
  await renderEditor({ kind: "prompt_grader", values: [""] });
  await waitFor(() => container.textContent!.includes("語氣 v2"));

  const options = Array.from(field<HTMLSelectElement>("#check-node-0-grader").options).map(
    (o) => o.textContent,
  );
  expect(options).toEqual(["選一個評分器", "引用出處 v1（平台通用）", "語氣 v2（這個 Workspace）"]);

  await act(async () => setValue(field("#check-node-0-grader"), WORKSPACE_GRADER.version_id));
  expect(latest).toEqual({ kind: "prompt_grader", values: [WORKSPACE_GRADER.version_id] });
});

test("a check keeps its pinned grader version when the latest list does not contain it", async () => {
  await renderEditor({ kind: "prompt_grader", values: ["11111111-2222-4333-8444-555555555555"] });
  await waitFor(() => container.textContent!.includes("語氣 v2"));
  const picker = field<HTMLSelectElement>("#check-node-0-grader");
  expect(picker.value).toBe("11111111-2222-4333-8444-555555555555");
  expect(picker.selectedOptions[0].textContent).toBe("已指定的版本（名稱未知）");
  expect(field("#check-node-0-heading").textContent).toContain("已指定版本（名稱未知）");
  expect(latest).toEqual({
    kind: "prompt_grader",
    values: ["11111111-2222-4333-8444-555555555555"],
  });
});

test("a fan-out needing more passes than it has values is flagged; at the count it is not", async () => {
  await renderEditor({
    kind: "each",
    values: ["a", "b"],
    children: [{ kind: "judge" }],
    at_least: 3,
  });
  expect(container.textContent).toContain("至少通過數要在 0 到 2 之間");

  await act(async () => setValue(field("#check-node-0-at-least"), "2"));
  expect(latest?.at_least).toBe(2);
  expect(container.textContent).not.toContain("至少通過數要在");
});

test("removing the root leaves the criterion without a check", async () => {
  await renderEditor({ kind: "judge" });
  await act(async () => button("拿掉整個檢查").click());
  expect(latest).toBeNull();
  expect(field("#check-editor-root")).toBeTruthy();
});

test("a workspace revises only its own grader, and only with a changed text and a reason", async () => {
  await renderNode(<GraderManager scope="workspace" />);
  await waitFor(() => container.textContent!.includes("語氣 v2"));

  expect(container.querySelector(`#grader-${PLATFORM_GRADER.id}-instructions`)).toBeNull();
  expect(container.textContent).toContain(PLATFORM_GRADER.instructions);

  const save = button("存成新版本");
  expect(save.disabled).toBe(true);
  expect(container.textContent).toContain("評分指示沒有變更");

  await act(async () =>
    setValue(field(`#grader-${WORKSPACE_GRADER.id}-instructions`), "太冷淡就不通過"),
  );
  expect(save.disabled).toBe(true);
  await act(async () => setValue(field(`#grader-${WORKSPACE_GRADER.id}-reason`), "更短"));
  expect(save.disabled).toBe(false);
  await act(async () => save.click());

  const sent = calls.find((c) => c.method === "POST");
  expect(sent?.url).toBe(`/evaluation/graders/${WORKSPACE_GRADER.id}/versions`);
  expect(JSON.parse(sent!.body!)).toEqual({ instructions: "太冷淡就不通過", reason: "更短" });
});

test("an operator's new grader goes to the platform list, and a refused name says why", async () => {
  refusal = { status: 409, error: "已經有同名的評分器" };
  await renderNode(<GraderManager scope="platform" />);
  await waitFor(() => container.textContent!.includes("引用出處 v1"));

  const create = button("新增評分器");
  await act(async () => setValue(field("#grader-create-name"), "引用出處"));
  await act(async () => setValue(field("#grader-create-instructions"), "要附出處"));
  expect(create.disabled).toBe(true);
  await act(async () => setValue(field("#grader-create-reason"), "第一版"));
  await act(async () => create.click());

  const sent = calls.find((c) => c.method === "POST");
  expect(sent?.url).toBe("/admin/evaluation/graders");
  expect(JSON.parse(sent!.body!)).toEqual({
    name: "引用出處",
    instructions: "要附出處",
    reason: "第一版",
  });
  await waitFor(() => container.querySelector('[role="alert"]') !== null);
  expect(field('[role="alert"]').textContent).toBe("已經有同名的評分器");
});

test.each(["workspace", "platform"] as const)(
  "a new %s grader keeps a named result and clears it for the next draft",
  async (scope) => {
    const grader = scope === "workspace" ? WORKSPACE_GRADER : PLATFORM_GRADER;
    const originalFetch = globalThis.fetch;
    vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
      if (init?.method === "POST") return json({ ...grader, name: "新評分器", version: 1 }, 201);
      return originalFetch(input, init);
    });
    await renderNode(<GraderManager scope={scope} />);
    await waitFor(() => container.textContent!.includes(grader.name));
    await act(async () => {
      field("#grader-create-heading").closest("details")!.open = true;
      setValue(field("#grader-create-name"), "新評分器");
      setValue(field("#grader-create-instructions"), "要附出處");
      setValue(field("#grader-create-reason"), "第一版");
    });
    await act(async () => button("新增評分器").click());
    await waitFor(() => field<HTMLInputElement>("#grader-create-name").value === "");
    expect(field("#grader-result").textContent).toContain("已儲存「新評分器」v1");
    expect(document.activeElement).toBe(field("#grader-result"));
    expect(field<HTMLInputElement>("#grader-create-name").value).toBe("");
    await act(async () => setValue(field("#grader-create-name"), "另一個草稿"));
    expect(container.querySelector("#grader-result")).toBeNull();
  },
);

for (const scope of ["workspace", "platform"] as const) {
  for (const operation of ["create", "revise"] as const) {
    test(`an uncertain ${scope} ${operation} preserves its draft through verification and a blocked resend`, async () => {
      const grader = scope === "workspace" ? WORKSPACE_GRADER : PLATFORM_GRADER;
      const path = scope === "workspace" ? "/evaluation/graders" : "/admin/evaluation/graders";
      const prefix = operation === "create" ? "grader-create" : `grader-${grader.id}`;
      let latest = grader;
      let writes = 0;
      let holdIdentity = false;
      let release!: () => void;
      const identityRead = new Promise<void>((resolve) => {
        release = resolve;
      });
      vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
        const url = String(input);
        if (url === "/me") {
          if (holdIdentity) await identityRead;
          return json({ ...ME, operator: true });
        }
        if (init?.method === "POST") {
          writes++;
          const body = JSON.parse(init.body as string);
          latest = {
            ...grader,
            name: body.name ?? grader.name,
            instructions: body.instructions,
            version: operation === "create" ? 1 : grader.version + writes,
            version_id:
              writes === 1
                ? "11111111-1111-4111-8111-111111111111"
                : "22222222-2222-4222-8222-222222222222",
          };
          return json(writes === 1 ? null : latest, 201);
        }
        if (url === path) return json({ graders: [latest] });
        return json({ error: "not stubbed" }, 404);
      });
      try {
        await renderNode(<GraderManager scope={scope} />);
        await waitFor(() => container.textContent!.includes(grader.name));
        await act(async () => {
          if (operation === "create") setValue(field("#grader-create-name"), "保留的名稱");
          setValue(field(`#${prefix}-instructions`), "保留的指示");
          setValue(field(`#${prefix}-reason`), "保留的原因");
        });
        await act(async () => button(operation === "create" ? "新增評分器" : "存成新版本").click());
        await waitFor(() => container.textContent!.includes("儲存結果尚未確認"));
        expect(document.activeElement?.getAttribute("role")).toBe("alert");
        expect(field<HTMLTextAreaElement>(`#${prefix}-instructions`).value).toBe("保留的指示");
        expect(field<HTMLInputElement>(`#${prefix}-reason`).value).toBe("保留的原因");
        expect(container.querySelector("#grader-result")).toBeNull();
        await act(async () => setValue(field(`#${prefix}-instructions`), "下一份未儲存的指示"));
        expect(container.textContent).toContain("儲存結果尚未確認");
        await act(async () => button("重新整理").click());
        await waitFor(
          () => queryClient.getQueryState(queryKeys.checks.graders(scope))?.fetchStatus === "idle",
        );
        expect(field<HTMLTextAreaElement>(`#${prefix}-instructions`).value).toBe(
          "下一份未儲存的指示",
        );
        expect(container.textContent).toContain("儲存結果尚未確認");
        expect(writes).toBe(1);
        holdIdentity = true;
        void queryClient.refetchQueries({ queryKey: queryKeys.me });
        await waitFor(() => queryClient.getQueryState(queryKeys.me)?.fetchStatus === "fetching");
        const resend = operation === "create" ? "重新送出新增" : "重新送出新版本";
        await act(async () => button(resend).click());
        await waitFor(() => container.textContent!.includes("這次操作尚未送出"));
        expect(container.textContent).toContain("儲存結果尚未確認");
        expect(writes).toBe(1);
        release();
        await waitFor(() => queryClient.getQueryState(queryKeys.me)?.fetchStatus === "idle");
        await act(async () => button(resend).click());
        await waitFor(() => container.querySelector("#grader-result") !== null);
        expect(field("#grader-result").textContent).toContain(
          `已儲存「${latest.name}」v${latest.version}`,
        );
        expect(container.textContent).not.toContain("儲存結果尚未確認");
        expect(writes).toBe(2);
      } finally {
        release();
        await queryClient.cancelQueries();
      }
    });
  }
}

test.each([false, true])(
  "a version read refreshes idle fields but preserves an in-flight write=%s",
  async (pending) => {
    let latest = WORKSPACE_GRADER;
    let release!: () => void;
    const write = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      if (String(input) === "/me") return json({ ...ME, operator: true });
      if (init?.method === "POST") {
        await write;
        latest = {
          ...latest,
          instructions: "送出中的指示",
          version: 4,
          version_id: "22222222-2222-4222-8222-222222222222",
        };
        return json(latest, 201);
      }
      return json({ graders: [latest] });
    });
    const instructions = `#grader-${WORKSPACE_GRADER.id}-instructions`;
    const reason = `#grader-${WORKSPACE_GRADER.id}-reason`;
    try {
      await renderNode(<GraderManager scope="workspace" />);
      await waitFor(() => container.textContent!.includes(WORKSPACE_GRADER.name));
      if (pending) {
        await act(async () => {
          setValue(field(instructions), "送出中的指示");
          setValue(field(reason), "送出中的原因");
          button("存成新版本").click();
        });
        await waitFor(() => container.textContent!.includes("存成新版本中…"));
      }
      latest = {
        ...latest,
        instructions: "剛讀到的新指示",
        version: 3,
        version_id: "11111111-1111-4111-8111-111111111111",
      };
      await act(async () =>
        queryClient.setQueryData(queryKeys.checks.graders("workspace"), { graders: [latest] }),
      );
      await waitFor(() => container.textContent!.includes(`${WORKSPACE_GRADER.name} v3`));
      expect(field<HTMLTextAreaElement>(instructions).value).toBe(
        pending ? "送出中的指示" : "剛讀到的新指示",
      );
      expect(field<HTMLInputElement>(reason).value).toBe(pending ? "送出中的原因" : "");
      release();
      if (pending) {
        await waitFor(() => container.querySelector("#grader-result") !== null);
        expect(field<HTMLInputElement>(reason).value).toBe("");
      }
    } finally {
      release();
      await queryClient.cancelQueries();
    }
  },
);

for (const scope of ["workspace", "platform"] as const) {
  const grader = scope === "workspace" ? WORKSPACE_GRADER : PLATFORM_GRADER;
  test.each(["instructions", "reason", "both", "cleared", "reverted"] as const)(
    `${scope} version refresh preserves an owned %s draft`,
    async (mode) => {
      await renderNode(<GraderManager scope={scope} />);
      await waitFor(() => container.textContent!.includes(grader.name));
      const instructions = field<HTMLTextAreaElement>(`#grader-${grader.id}-instructions`);
      const reason = field<HTMLInputElement>(`#grader-${grader.id}-reason`);
      await act(async () => {
        if (mode !== "reason") setValue(instructions, "未送出的評分指示");
        if (mode !== "instructions") setValue(reason, "未送出的變更原因");
      });
      if (mode === "cleared" || mode === "reverted") {
        await act(async () => {
          setValue(instructions, mode === "cleared" ? "" : grader.instructions);
          setValue(reason, "");
        });
      }
      const expected = {
        instructions:
          mode === "cleared"
            ? ""
            : mode === "reason" || mode === "reverted"
              ? grader.instructions
              : "未送出的評分指示",
        reason: mode === "reason" || mode === "both" ? "未送出的變更原因" : "",
      };
      const refreshed = {
        ...grader,
        instructions: "剛讀到的另一份評分指示",
        version: grader.version + 1,
        version_id: "11111111-1111-4111-8111-111111111111",
      };
      await act(async () =>
        queryClient.setQueryData(queryKeys.checks.graders(scope), { graders: [refreshed] }),
      );
      await waitFor(() => container.textContent!.includes(`${grader.name} v${refreshed.version}`));
      expect(field(".grader-instructions").textContent).toBe("剛讀到的另一份評分指示");
      expect(instructions.value).toBe(expected.instructions);
      expect(reason.value).toBe(expected.reason);
      expect(calls.filter((call) => call.method === "POST")).toEqual([]);
    },
  );

  test(`${scope} successful revision lets pristine fields follow the next version`, async () => {
    let latest = grader;
    vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
      if (String(input) === "/me") return json({ ...ME, operator: true });
      if (init?.method === "POST") {
        latest = {
          ...grader,
          instructions: "已保存的評分指示",
          version: grader.version + 1,
          version_id: "22222222-2222-4222-8222-222222222222",
        };
        return json(latest, 201);
      }
      return json({ graders: [latest] });
    });
    await renderNode(<GraderManager scope={scope} />);
    await waitFor(() => container.textContent!.includes(grader.name));
    const instructions = field<HTMLTextAreaElement>(`#grader-${grader.id}-instructions`);
    const reason = field<HTMLInputElement>(`#grader-${grader.id}-reason`);
    await act(async () => {
      setValue(instructions, "已保存的評分指示");
      setValue(reason, "改善判定方式");
      button("存成新版本").click();
    });
    await waitFor(() => container.querySelector("#grader-result") !== null);
    await waitFor(() => reason.value === "");
    latest = {
      ...latest,
      instructions: "之後讀到的評分指示",
      version: grader.version + 2,
      version_id: "33333333-3333-4333-8333-333333333333",
    };
    await act(async () =>
      queryClient.setQueryData(queryKeys.checks.graders(scope), { graders: [latest] }),
    );
    await waitFor(() => container.textContent!.includes(`${grader.name} v${latest.version}`));
    expect(instructions.value).toBe("之後讀到的評分指示");
    expect(reason.value).toBe("");
  });
}

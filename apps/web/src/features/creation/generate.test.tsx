import { HIT_FACETS, ME as SESSION } from "../../testing/fixtures/platform";
import { StrictMode, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import App from "../../app/App";
import { queryClient } from "../../core/api/queryClient";
import { router } from "../../app/router";
import { GenerationFailureFailureEnum } from "@skillhub/api-client-ts";
import { DEFAULT_WAIT_MS, pollUntil } from "../../testing/poll";
import { preloadEveryPage } from "../../testing/pages";

beforeAll(preloadEveryPage);

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  queryClient.clear();
  window.history.pushState({}, "", "/");
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function render() {
  await act(async () => {
    root = createRoot(container);
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
  });
  if (container.querySelector(".app-shell") && router.state.location.pathname !== "/") {
    await act(async () => {
      await router.navigate({ to: "/", search: {} });
    });
  }
  await waitFor(() => container.querySelector("input") !== null);
}

const NO_RESULTS = {
  query: "沒有人做過的事",
  results: [],
  total: 0,
  limit: 20,
  truncated: false,
  degraded: false,
  partial_index: false,
  filtered_out: false,
  no_results: true,
  query_suggestion: "試著說出你手上的檔案格式。",
};

interface StubSessionOptions {
  features?: Record<string, boolean>;
  failures?: unknown[];
  generateResult?: unknown;
  generateRejection?: unknown;
  referenceSearch?: { query: string; result: unknown; ownSkills?: unknown };
  generateError?: { status: number; error: string };
  historyError?: { status: number; error: string };
  referenceSearchError?: { status: number; error: string };
  ownSkillsError?: { status: number; error: string };
  allowance?: unknown;
}

function postResult(path: string, options: StubSessionOptions): Response {
  const { generateResult, generateRejection, generateError } = options;
  if (path === "/skills/generate" && generateResult) {
    return new Response(JSON.stringify(generateResult), { status: 201 });
  }
  if (path === "/skills/generate" && generateRejection) {
    return new Response(JSON.stringify(generateRejection), { status: 422 });
  }
  if (path === "/skills/generate" && generateError) {
    return new Response(JSON.stringify({ error: generateError.error }), {
      status: generateError.status,
    });
  }
  return new Response(JSON.stringify({ error: "not implemented in this stub" }), { status: 502 });
}

function referenceSearchResult(url: URL, options: StubSessionOptions): Response {
  const { referenceSearch, referenceSearchError } = options;
  const query = url.searchParams.get("q") ?? "";
  if (referenceSearchError && query === referenceSearch?.query) {
    return new Response(JSON.stringify({ error: referenceSearchError.error }), {
      status: referenceSearchError.status,
    });
  }
  if (referenceSearch && query === referenceSearch.query) {
    return new Response(JSON.stringify(referenceSearch.result), { status: 200 });
  }
  return new Response(JSON.stringify(NO_RESULTS), { status: 200 });
}

function stubSession(options: StubSessionOptions = {}) {
  const { features, failures, referenceSearch, historyError, ownSkillsError } = options;
  const posted: { path: string; body: string }[] = [];
  const searchGets: string[] = [];
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    const path = url.pathname;
    if (init?.method === "POST") {
      posted.push({ path, body: String(init.body ?? "") });
      return Promise.resolve(postResult(path, options));
    }
    if (path === "/skills/generate/allowance") {
      return Promise.resolve(
        options.allowance === undefined
          ? new Response(JSON.stringify({ error: "not found" }), { status: 404 })
          : new Response(JSON.stringify(options.allowance), { status: 200 }),
      );
    }
    if (path === "/skills/generate/failures") {
      if (historyError) {
        return Promise.resolve(
          new Response(JSON.stringify({ error: historyError.error }), {
            status: historyError.status,
          }),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ failures: failures ?? [] }), { status: 200 }),
      );
    }
    if (path.startsWith("/api/skills/catalog")) {
      return Promise.resolve(
        new Response(JSON.stringify({ results: [], limit: 20, total: 0, truncated: false }), {
          status: 200,
        }),
      );
    }
    if (path.startsWith("/api/skills/search")) {
      searchGets.push(path + url.search);
      return Promise.resolve(referenceSearchResult(url, options));
    }
    if (path === "/skills" && ownSkillsError) {
      return Promise.resolve(
        new Response(JSON.stringify({ error: ownSkillsError.error }), {
          status: ownSkillsError.status,
        }),
      );
    }
    if (path === "/skills" && referenceSearch?.ownSkills) {
      return Promise.resolve(
        new Response(JSON.stringify(referenceSearch.ownSkills), { status: 200 }),
      );
    }
    if (path === "/me") {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            ...SESSION,
            email: "t@example.com",
            display_name: "tester",
            deletion_requested_at: null,
            purge_after: null,
            deletion_scope: null,
            ...(features ? { features } : {}),
          }),
          { status: 200 },
        ),
      );
    }
    return Promise.resolve(
      new Response(JSON.stringify({ skills: [], total: 0, limit: 100, truncated: false }), {
        status: 200,
      }),
    );
  });
  return { posted, searchGets };
}

async function submitSearch(text: string) {
  const input = container.querySelector("input")!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setValue.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    container
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await waitFor(() => !container.textContent?.includes("搜尋中…"));
}

function waitFor(done: () => boolean, timeoutMs = DEFAULT_WAIT_MS) {
  return pollUntil(done, () => container.textContent, timeoutMs, { flushBeforeFirstCheck: true });
}

test("GEN-008: the generate entry point is absent until /me says the flag is on", async () => {
  stubSession();
  await render();
  await submitSearch("沒有人做過的事");

  expect(container.textContent).toContain("沒有夠接近的小工具");
  expect(container.textContent).not.toContain("讓平台依你的描述做一個");
  expect(container.querySelector("#generate-task")).toBeNull();
});

test("GEN-008: with the flag on, the entry point appears in the no-results state", async () => {
  stubSession({ features: { generate_skill: true } });
  await render();
  await submitSearch("沒有人做過的事");

  expect(container.textContent).toContain("讓平台依你的描述做一個");
  const box = container.querySelector<HTMLTextAreaElement>("#generate-task");
  expect(box).not.toBeNull();
  expect(container.textContent).toContain("試著說出你手上的檔案格式。");
  expect(box!.value).toBe("沒有人做過的事");
});

test("GEN-008: a session that expires while generating says 需要登入, not the server error", async () => {
  const { posted } = stubSession({
    features: { generate_skill: true },
    generateError: { status: 401, error: "not authenticated" },
  });
  await render();
  await act(async () => {
    await router.navigate({ to: "/", search: { q: "寫一個摘要器" } });
  });
  await waitFor(() => container.querySelector("#generate-task") !== null);

  const task = container.querySelector<HTMLTextAreaElement>("#generate-task")!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  await act(async () => {
    setValue.call(task, "寫一個摘要器");
    task.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    task.closest("section")!.querySelector<HTMLButtonElement>('button[type="button"]')!.click();
  });
  await waitFor(() => (container.textContent ?? "").includes("需要登入"));

  expect(posted).toHaveLength(1);
  expect(container.textContent).not.toContain("not authenticated");
});

test.each([
  [429, "太多請求了，請在 7 秒後再試。"],
  [503, "平台暫停中，這次沒有呼叫模型、也沒有扣點。請稍後再試。"],
  [400, "其中一個參考的 Skill 無法使用，請換一個再試一次。"],
])("a generation refused with %i shows the server's own sentence %s", async (status, said) => {
  stubSession({ features: { generate_skill: true }, generateError: { status, error: said } });
  await render();
  await act(async () => {
    await router.navigate({ to: "/", search: { q: "寫一個摘要器" } });
  });
  await waitFor(() => container.querySelector("#generate-task") !== null);

  await act(async () => {
    container
      .querySelector<HTMLTextAreaElement>("#generate-task")!
      .closest("section")!
      .querySelector<HTMLButtonElement>('button[type="button"]')!
      .click();
  });
  await waitFor(() => (container.textContent ?? "").includes(said));
});

test.each([
  [500, "請檢查連線後再試一次"],
  [409, "已經有一個生成在進行，等它完成後再試一次"],
  [429, "送出太頻繁了，請稍等一下再試"],
  [502, "模型服務這次沒有回應，沒有建立任何東西"],
  [503, "暫時無法確認生成額度，這次沒有扣用任何額度"],
])(
  "GEN-008: a generation failing with %i says %s instead of the server error",
  async (status, said) => {
    stubSession({
      features: { generate_skill: true },
      generateError: { status, error: "provider unavailable" },
    });
    await render();
    await act(async () => {
      await router.navigate({ to: "/", search: { q: "寫一個摘要器" } });
    });
    await waitFor(() => container.querySelector("#generate-task") !== null);

    await act(async () => {
      container
        .querySelector<HTMLTextAreaElement>("#generate-task")!
        .closest("section")!
        .querySelector<HTMLButtonElement>('button[type="button"]')!
        .click();
    });
    await waitFor(() => (container.textContent ?? "").includes(said));

    expect(container.textContent).not.toContain("provider unavailable");
  },
);

test("GEN-008: an expired session while reading failures says 需要登入, not the server error", async () => {
  stubSession({
    features: { generate_skill: true },
    historyError: { status: 401, error: "not authenticated" },
  });
  await render();
  await act(async () => {
    await router.navigate({ to: "/", search: { q: "寫一個摘要器" } });
  });
  await waitFor(() => (container.textContent ?? "").includes("需要登入"));

  expect(container.textContent).not.toContain("not authenticated");
});

test("GEN-002/GEN-004: a generated skill's source is stated, and its two absences with it", async () => {
  const { GeneratedNotice } = await import("./components/GeneratedNotice");
  await act(async () => {
    root = createRoot(container);
    root.render(<GeneratedNotice />);
  });

  const text = container.textContent ?? "";
  expect(text).toContain("沒有經過任何人工檢視");
  expect(text).toContain("沒有任何試跑證據");
  expect(text).not.toContain("新建立");
  expect(text).not.toContain("來源未知");
});

test("GEN-003: past failures are readable, and the task description is not among them", async () => {
  stubSession({
    features: { generate_skill: true },
    failures: [
      {
        occurred_at: "2026-08-23T10:00:00Z",
        failure: "blocked",
        attempts: 2,
        codes: ["name-invalid"],
      },
      { occurred_at: "2026-08-23T09:00:00Z", failure: "quota", attempts: 0 },
    ],
  });
  await render();
  await submitSearch("沒有人做過的事");
  await waitFor(() => (container.textContent ?? "").includes("最近沒有成功的生成"));

  const text = container.textContent ?? "";
  expect(text).toContain("最近沒有成功的生成（2 次）");
  expect(text).toContain("name-invalid");
  expect(text).toContain("沒有呼叫模型，也沒有扣點");
  expect(text).toContain("這裡沒有記下你當時輸入的任務描述");
});

test("GEN-003: a workspace with no failures is shown no history section", async () => {
  stubSession({ features: { generate_skill: true } });
  await render();
  await submitSearch("沒有人做過的事");

  expect(container.textContent).toContain("讓平台依你的描述做一個");
  expect(container.textContent).not.toContain("最近沒有成功的生成");
});

test("GEN-008: the bounds the server enforces are stated before the button, and the cost is a sourced estimate", async () => {
  stubSession({ features: { generate_skill: true } });
  await render();
  await submitSearch("沒有人做過的事");

  const text = container.textContent ?? "";
  expect(text).toContain("這一次最多會用到");
  expect(text).toContain("4,000 字");
  expect(text).toContain("推理加輸出合計 16,000 token");
  expect(text).toContain("最多嘗試 2 次");
  expect(text).not.toContain("尚未定值");
  expect(text).toContain("約 US$0.003–$0.03");
  expect(text).toContain("多數落在 US$0.006 上下");
  expect(text).toContain("估計值，非報價");
  expect(text).toContain("2026-08-25 對真實閘道生成 10 次的實付分布");
  expect(text).toContain("平台沒有為單次生成設定費用上限");
  const dd = (needle: string) =>
    Array.from(container.querySelectorAll("dd")).find((n) => n.textContent?.includes(needle));
  expect(dd("估計值，非報價")?.closest("details"), "預估成本被折進去了").toBeNull();
  expect(dd("16,000 token")?.closest("details"), "上限那一列還攤在表單上").not.toBeNull();
  expect(container.querySelector<HTMLTextAreaElement>("#generate-task")!.maxLength).toBe(-1);
});

test("GEN-001: the description counter counts what the server counts (runes, not UTF-16 units)", async () => {
  stubSession({ features: { generate_skill: true } });
  await render();
  await submitSearch("沒有人做過的事");

  await act(async () => {
    const textarea = container.querySelector("#generate-task")!;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    setter.call(textarea, "一二三🙂");
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });

  const count = container.querySelector("#generate-task-count")!;
  expect(count, "沒有計數器").not.toBeNull();
  expect(count.textContent).toContain("4 / 4,000 字");
  expect(
    container
      .querySelector<HTMLTextAreaElement>("#generate-task")!
      .getAttribute("aria-describedby"),
  ).toBe("generate-task-count");
});

test("GEN-005: the diagram's accepted types and size ceiling are stated before the picker, not after a refusal", async () => {
  stubSession({ features: { generate_skill: true } });
  await render();
  await submitSearch("沒有人做過的事");

  const note = container.querySelector("#generate-diagram-note")!;
  expect(note, "檔案選擇器旁邊沒有說出它會擋什麼").not.toBeNull();
  expect(note.textContent).toContain("PNG、JPEG 或 WebP");
  expect(note.textContent).toContain("最多 4,000,000 位元組（約 3.8 MB）");
  expect(container.querySelector("#generate-diagram-file")!.getAttribute("aria-describedby")).toBe(
    "generate-diagram-note",
  );
});

test.each([
  [0, "請選擇最多 4,000,000 位元組（約 3.8 MB） 以內的流程圖。"],
  [1, undefined],
  [4_000_000, undefined],
  [4_000_001, "請選擇最多 4,000,000 位元組（約 3.8 MB） 以內的流程圖。"],
])(
  "GEN-005: a %i-byte diagram is judged against the ceiling the picker states",
  async (size, problem) => {
    const { diagramProblem } = await import("./diagram.model");
    const { GENERATE_MAX_DIAGRAM_BYTES } = await import("./generate.model");
    const png = new File([new Uint8Array(size)], "flow.png", { type: "image/png" });

    expect(diagramProblem(png, GENERATE_MAX_DIAGRAM_BYTES)).toBe(problem);
  },
);

test("GEN-003: every failure value in the contract has a sentence", async () => {
  const { FAILURE_SENTENCE } = await import("./generate.model");
  for (const value of Object.values(GenerationFailureFailureEnum)) {
    const sentence = FAILURE_SENTENCE[value as keyof typeof FAILURE_SENTENCE];
    expect(sentence, `no sentence for failure ${JSON.stringify(value)}`).toBeTypeOf("function");
  }
});

test("GEN-008: a successful generation does not re-run the search behind it", async () => {
  const { searchGets } = stubSession({
    features: { generate_skill: true },
    failures: [],
    generateResult: {
      skill_id: "sk-1",
      version_id: "ver-1",
      version_number: 1,
      content_hash: "hash-1",
      duplicate: false,
      findings: { errors: [], warnings: [], infos: [] },
      attempts: 1,
      generator_model: "stub",
      generator_prompt_version: "stub/v1",
    },
  });
  await render();
  await submitSearch("沒有人做過的事");
  const before = searchGets.length;

  await act(async () => {
    container.querySelectorAll("button").forEach((b) => {
      if (b.textContent === "生成一個小工具") b.click();
    });
  });
  await waitFor(() => (container.textContent ?? "").includes("已經產生一個小工具"));

  expect(searchGets.length).toBe(before);
  const versionLink = Array.from(container.querySelectorAll("a")).find((link) =>
    link.textContent?.includes("開啟 v1 並繼續驗證"),
  );
  expect(versionLink?.getAttribute("href")).toBe("/skills/sk-1/versions/ver-1");
  const testCaseLink = Array.from(container.querySelectorAll("a")).find((link) =>
    link.textContent?.includes("先建立測試題再試跑"),
  );
  const testCaseURL = new URL(testCaseLink!.href);
  expect(testCaseURL.pathname).toBe("/lab/test-cases");
  expect(testCaseURL.searchParams.get("skill")).toBe("sk-1");
  expect(testCaseURL.searchParams.get("version")).toBe("ver-1");
});

test("設計 §3 第 9 條：生成失敗底下的發現分組是它的內容，不是它的兄弟", async () => {
  stubSession({
    features: { generate_skill: true },
    failures: [],
    generateRejection: {
      attempts: 1,
      errors: [
        {
          severity: "error",
          code: "skill-md-missing",
          message: "SKILL.md not found at package root",
        },
      ],
      warnings: [],
      infos: [],
    },
  });
  await render();
  await submitSearch("沒有人做過的事");
  await act(async () => {
    container.querySelectorAll("textarea").forEach((t) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      setter.call(t, "把 PDF 轉成摘要");
      t.dispatchEvent(new Event("input", { bubbles: true }));
    });
  });
  await act(async () => {
    container.querySelectorAll("button").forEach((b) => {
      if (b.textContent === "生成一個小工具") b.click();
    });
  });
  await waitFor(() => (container.textContent ?? "").includes("阻擋錯誤"));

  const outline = Array.from(container.querySelectorAll("h2,h3,h4")).map(
    (h) => `${h.tagName.toLowerCase()} ${h.textContent?.trim().slice(0, 12)}`,
  );
  const failure = outline.findIndex((h) => h.includes("生成失敗"));
  expect(failure, `生成失敗 not in the outline: ${outline.join(" | ")}`).toBeGreaterThan(-1);
  expect(outline[failure]).toMatch(/^h3 /);
  expect(outline[failure + 1], outline.join(" | ")).toMatch(/^h4 阻擋錯誤/);
});

test("GEN-003: the collision sentence does not claim the neighbour is not generated", async () => {
  const { failureSentence } = await import("./generate.model");
  const sentence = failureSentence({
    occurred_at: "2026-08-24T01:00:00Z",
    failure: "rejected",
    attempts: 1,
    collision: true,
  });
  expect(sentence).toContain("同名");
  expect(sentence).not.toContain("不是生成的");
});

test("GEN-005: a diagram file with no text enables submit and posts the diagram, not task_description", async () => {
  const { posted } = stubSession({ features: { generate_skill: true } });
  await render();
  await submitSearch("沒有人做過的事");

  await act(async () => {
    const textarea = container.querySelector("#generate-task")!;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    setter.call(textarea, "");
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });

  const fileInput = container.querySelector<HTMLInputElement>("#generate-diagram-file")!;
  const file = new File([new Uint8Array([137, 80, 78, 71])], "flow.png", { type: "image/png" });
  await act(async () => {
    Object.defineProperty(fileInput, "files", { value: [file], configurable: true });
    Object.defineProperty(fileInput, "value", {
      value: "C:\\fakepath\\flow.png",
      writable: true,
      configurable: true,
    });
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await waitFor(() => (container.textContent ?? "").includes("flow.png"));

  const submitBtn = Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent === "生成一個小工具",
  )!;
  expect(submitBtn.disabled).toBe(false);

  await act(async () => {
    submitBtn.click();
  });
  await waitFor(() => posted.some((p) => p.path === "/skills/generate"));

  const body = JSON.parse(posted.find((p) => p.path === "/skills/generate")!.body);
  expect(body.diagram.media_type).toBe("image/png");
  expect(typeof body.diagram.data).toBe("string");
  expect(body.diagram.data.length).toBeGreaterThan(0);
  expect(body.task_description).toBeUndefined();
});

test("GEN-005: an oversized file is refused client-side with an alert, and nothing is posted", async () => {
  const { posted } = stubSession({ features: { generate_skill: true } });
  await render();
  await submitSearch("沒有人做過的事");

  const fileInput = container.querySelector<HTMLInputElement>("#generate-diagram-file")!;
  const big = new File([new Uint8Array(4_000_001)], "big.png", { type: "image/png" });
  await act(async () => {
    Object.defineProperty(fileInput, "files", { value: [big], configurable: true });
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));
  });

  const alert = container.querySelector('[role="alert"]');
  expect(alert?.textContent).toBe("請選擇最多 4,000,000 位元組（約 3.8 MB） 以內的流程圖。");
  expect(posted.some((p) => p.path === "/skills/generate")).toBe(false);
});

test("GEN-005: a diagram file at exactly the size ceiling is accepted", async () => {
  const { posted } = stubSession({ features: { generate_skill: true } });
  await render();
  await submitSearch("沒有人做過的事");

  const fileInput = container.querySelector<HTMLInputElement>("#generate-diagram-file")!;
  const atCeiling = new File([new Uint8Array(4_000_000)], "ok.png", { type: "image/png" });
  await act(async () => {
    Object.defineProperty(fileInput, "files", { value: [atCeiling], configurable: true });
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await waitFor(() => (container.textContent ?? "").includes("ok.png"));

  expect(container.querySelector('[role="alert"]')).toBeNull();
  const submitBtn = Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent === "生成一個小工具",
  )!;
  expect(submitBtn.disabled).toBe(false);

  await act(async () => {
    submitBtn.click();
  });
  await waitFor(() => posted.some((p) => p.path === "/skills/generate"));
});

test("GEN-005: a diagram file with an unsupported MIME type is refused with its own message", async () => {
  const { posted } = stubSession({ features: { generate_skill: true } });
  await render();
  await submitSearch("沒有人做過的事");

  const fileInput = container.querySelector<HTMLInputElement>("#generate-diagram-file")!;
  const wrongType = new File([new Uint8Array([1, 2, 3, 4])], "flow.gif", { type: "image/gif" });
  await act(async () => {
    Object.defineProperty(fileInput, "files", { value: [wrongType], configurable: true });
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));
  });

  const alert = container.querySelector('[role="alert"]');
  expect(alert?.textContent).toBe("流程圖只收 PNG、JPEG 或 WebP。");
  expect(posted.some((p) => p.path === "/skills/generate")).toBe(false);
});

test("GEN-001: typing past the rune ceiling warns that the server will enforce it, without disabling submit", async () => {
  stubSession({ features: { generate_skill: true } });
  await render();
  await submitSearch("沒有人做過的事");

  await act(async () => {
    const textarea = container.querySelector("#generate-task")!;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    setter.call(textarea, "字".repeat(4001));
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });

  const count = container.querySelector("#generate-task-count")!;
  expect(count.textContent).toContain("4,001 / 4,000 字");
  expect(count.textContent).toContain("——超過了，送出會被伺服器擋下");
  const submitBtn = Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent === "生成一個小工具",
  )!;
  expect(submitBtn.disabled).toBe(false);
});

const REFERENCE_HIT = (n: number) => ({
  ...HIT_FACETS,
  skill_id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  name: `參考小工具 ${n}`,
  summary: `摘要 ${n}`,
  summary_source: "package",
  rank: null,
});

test("GEN-006: searching lists a result, and ticking it sends reference_skill_ids with the task text", async () => {
  const { posted } = stubSession({
    features: { generate_skill: true },
    failures: [],
    referenceSearch: {
      query: "分析報表",
      result: {
        query: "分析報表",
        results: [REFERENCE_HIT(1)],
        total: 1,
        limit: 20,
        truncated: false,
        degraded: false,
        partial_index: false,
        filtered_out: false,
        no_results: false,
      },
    },
  });
  await render();
  await submitSearch("沒有人做過的事");

  await act(async () => {
    const textarea = container.querySelector("#generate-task")!;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    setter.call(textarea, "把 PDF 轉成摘要");
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });

  const refInput = container.querySelector<HTMLInputElement>("#generate-reference-query")!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(refInput, "分析報表");
    refInput.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await waitFor(() => (container.textContent ?? "").includes("參考小工具 1"));

  const checkbox = Array.from(
    container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
  ).find((c) => c.closest("li")?.textContent?.includes("參考小工具 1"))!;
  await act(async () => {
    checkbox.click();
  });

  const submitBtn = Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent === "生成一個小工具",
  )!;
  await act(async () => {
    submitBtn.click();
  });
  await waitFor(() => posted.some((p) => p.path === "/skills/generate"));

  const body = JSON.parse(posted.find((p) => p.path === "/skills/generate")!.body);
  expect(body.reference_skill_ids).toEqual(["00000000-0000-4000-8000-000000000001"]);
  expect(body.task_description).toBe("把 PDF 轉成摘要");
});

test("GEN-006: a fourth reference selection is not possible", async () => {
  stubSession({
    features: { generate_skill: true },
    failures: [],
    referenceSearch: {
      query: "分析報表",
      result: {
        query: "分析報表",
        results: [REFERENCE_HIT(1), REFERENCE_HIT(2), REFERENCE_HIT(3), REFERENCE_HIT(4)],
        total: 4,
        limit: 20,
        truncated: false,
        degraded: false,
        partial_index: false,
        filtered_out: false,
        no_results: false,
      },
    },
  });
  await render();
  await submitSearch("沒有人做過的事");

  const refInput = container.querySelector<HTMLInputElement>("#generate-reference-query")!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(refInput, "分析報表");
    refInput.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await waitFor(() => (container.textContent ?? "").includes("參考小工具 4"));

  function checkboxFor(name: string) {
    return Array.from(container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')).find(
      (c) => c.closest("li")?.textContent?.includes(name),
    )!;
  }
  for (const n of [1, 2, 3]) {
    await act(async () => {
      checkboxFor(`參考小工具 ${n}`).click();
    });
  }

  const fourth = checkboxFor("參考小工具 4");
  expect(fourth.disabled).toBe(true);
  await act(async () => {
    fourth.click();
  });
  expect(fourth.checked).toBe(false);
  expect(container.textContent).toContain("已經選滿 3 個");
});

test("GEN-005: a FileReader error is shown as an alert and nothing is posted while reading", async () => {
  const { posted } = stubSession({ features: { generate_skill: true } });
  await render();
  await submitSearch("沒有人做過的事");

  const readers: FakeFileReader[] = [];
  class FakeFileReader {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    result: string | ArrayBuffer | null = null;
    readAsDataURL() {
      readers.push(this);
    }
  }
  vi.stubGlobal("FileReader", FakeFileReader as unknown as typeof FileReader);

  const fileInput = container.querySelector<HTMLInputElement>("#generate-diagram-file")!;
  const file = new File([new Uint8Array([137, 80, 78, 71])], "flow.png", { type: "image/png" });
  await act(async () => {
    Object.defineProperty(fileInput, "files", { value: [file], configurable: true });
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));
  });

  const submitBtn = Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent === "生成一個小工具",
  )!;
  expect(submitBtn.disabled).toBe(true);
  expect(fileInput.disabled).toBe(true);
  expect(container.querySelector('[role="status"]')?.textContent).toContain("正在讀取流程圖");
  expect(submitBtn.getAttribute("aria-describedby")).toBe("generate-diagram-reading");

  await act(async () => {
    readers.at(-1)!.onerror?.();
  });

  expect(fileInput.disabled).toBe(false);
  expect(fileInput.value).toBe("");
  const alert = container.querySelector('[role="alert"]');
  expect(alert?.textContent).toContain("讀取圖片失敗，請重新選擇。");
  expect(posted.some((p) => p.path === "/skills/generate")).toBe(false);
});

test("GEN-005: replacing a diagram clears the old diagram before the new file finishes reading", async () => {
  stubSession({ features: { generate_skill: true } });
  await render();
  await submitSearch("沒有人做過的事");

  const readers: FakeFileReader[] = [];
  class FakeFileReader {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    result: string | ArrayBuffer | null = null;
    readAsDataURL() {
      readers.push(this);
    }
  }
  vi.stubGlobal("FileReader", FakeFileReader as unknown as typeof FileReader);

  const fileInput = container.querySelector<HTMLInputElement>("#generate-diagram-file")!;
  const oldFile = new File([new Uint8Array([137, 80, 78, 71])], "old.png", {
    type: "image/png",
  });
  await act(async () => {
    Object.defineProperty(fileInput, "files", { value: [oldFile], configurable: true });
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await act(async () => {
    readers[0].result = "data:image/png;base64,iVBORw==";
    readers[0].onload?.();
  });
  expect(container.textContent).toContain("old.png");

  const replacement = new File([new Uint8Array([137, 80, 78, 71])], "replacement.png", {
    type: "image/png",
  });
  await act(async () => {
    Object.defineProperty(fileInput, "files", { value: [replacement], configurable: true });
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));
  });

  expect(container.textContent).not.toContain("old.png");
  await act(async () => {
    readers[1].onerror?.();
  });
  expect(container.textContent).not.toContain("old.png");
});

test("GEN-006: an empty reference search is stated instead of rendering unexplained blank lists", async () => {
  stubSession({
    features: { generate_skill: true },
    referenceSearch: {
      query: "沒有這個項目",
      result: { ...NO_RESULTS, query: "沒有這個項目" },
      ownSkills: { skills: [], total: 0, limit: 100, truncated: false },
    },
  });
  await render();
  await submitSearch("沒有人做過的事");

  const input = container.querySelector<HTMLInputElement>("#generate-reference-query")!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(input, "沒有這個項目");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await waitFor(() => (container.textContent ?? "").includes("目錄裡沒有符合的小工具"));

  expect(container.textContent).toContain("資產庫裡沒有符合項目");
});

test("GEN-006: reference search and owned-skill failures are not presented as empty results", async () => {
  stubSession({
    features: { generate_skill: true },
    referenceSearch: { query: "分析報表", result: NO_RESULTS },
    referenceSearchError: { status: 503, error: "search backend unavailable" },
    ownSkillsError: { status: 503, error: "workspace backend unavailable" },
  });
  await render();
  await submitSearch("沒有人做過的事");

  const input = container.querySelector<HTMLInputElement>("#generate-reference-query")!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(input, "分析報表");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await waitFor(() => (container.textContent ?? "").includes("暫時無法讀取參考小工具的搜尋結果"));

  expect(container.textContent).toContain("暫時無法讀取資產庫中的小工具");
  expect(container.textContent).not.toContain("search backend unavailable");
  expect(container.textContent).not.toContain("workspace backend unavailable");
});

test("GEN-005: removing a diagram then re-selecting the same file shows it again", async () => {
  stubSession({ features: { generate_skill: true } });
  await render();
  await submitSearch("沒有人做過的事");

  const fileInput = container.querySelector<HTMLInputElement>("#generate-diagram-file")!;
  const file = new File([new Uint8Array([137, 80, 78, 71])], "flow.png", { type: "image/png" });
  await act(async () => {
    Object.defineProperty(fileInput, "files", { value: [file], configurable: true });
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await waitFor(() => (container.textContent ?? "").includes("已選擇 flow.png"));

  await act(async () => {
    Array.from(container.querySelectorAll("button"))
      .find((b) => b.textContent === "移除")!
      .click();
  });
  expect(container.textContent).not.toContain("已選擇 flow.png");
  expect(fileInput.value).toBe("");

  await act(async () => {
    Object.defineProperty(fileInput, "files", { value: [file], configurable: true });
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await waitFor(() => (container.textContent ?? "").includes("已選擇 flow.png"));
  expect(container.textContent).toContain("已選擇 flow.png");
});

test("a removed diagram leaves no selected line and no remove button behind", async () => {
  stubSession({ features: { generate_skill: true } });
  await render();
  await submitSearch("沒有人做過的事");

  const fileInput = container.querySelector<HTMLInputElement>("#generate-diagram-file")!;
  const file = new File([new Uint8Array([137, 80, 78, 71])], "flow.png", { type: "image/png" });
  await act(async () => {
    Object.defineProperty(fileInput, "files", { value: [file], configurable: true });
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await waitFor(() => (container.textContent ?? "").includes("已選擇 flow.png"));

  await act(async () => {
    Array.from(container.querySelectorAll("button"))
      .find((b) => b.textContent === "移除")!
      .click();
  });
  expect(container.textContent).not.toContain("已選擇");
  expect(Array.from(container.querySelectorAll("button")).map((b) => b.textContent)).not.toContain(
    "移除",
  );
});

test("GEN-006: a reference-unusable 422 renders verbatim and keeps the selected chips", async () => {
  stubSession({
    features: { generate_skill: true },
    failures: [],
    generateRejection: { error: "其中一個參考的小工具無法使用，請換一個再試一次。" },
    referenceSearch: {
      query: "分析報表",
      result: {
        query: "分析報表",
        results: [REFERENCE_HIT(1)],
        total: 1,
        limit: 20,
        truncated: false,
        degraded: false,
        partial_index: false,
        filtered_out: false,
        no_results: false,
      },
    },
  });

  await render();
  await submitSearch("沒有人做過的事");

  const refInput = container.querySelector<HTMLInputElement>("#generate-reference-query")!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(refInput, "分析報表");
    refInput.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await waitFor(() => (container.textContent ?? "").includes("參考小工具 1"));

  await act(async () => {
    Array.from(container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'))
      .find((c) => c.closest("li")?.textContent?.includes("參考小工具 1"))!
      .click();
  });

  const submitBtn = Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent === "生成一個小工具",
  )!;
  await act(async () => {
    submitBtn.click();
  });
  await waitFor(() => container.querySelector('[role="alert"]') !== null);

  const alert = container.querySelector('[role="alert"]');
  expect(alert?.textContent).toContain("其中一個參考的小工具無法使用，請換一個再試一次。");
  expect(container.textContent).toContain("參考小工具 1 ✕");
});

test("GEN-006: the reference picker's search carries purpose=reference, Home's does not", async () => {
  const { searchGets } = stubSession({
    features: { generate_skill: true },
    failures: [],
    referenceSearch: {
      query: "分析報表",
      result: {
        query: "分析報表",
        results: [REFERENCE_HIT(1)],
        total: 1,
        limit: 20,
        truncated: false,
        degraded: false,
        partial_index: false,
        filtered_out: false,
        no_results: false,
      },
    },
  });
  await render();
  await submitSearch("沒有人做過的事");

  const homeSearchUrl = searchGets.find((u) => !u.includes("purpose="));
  expect(homeSearchUrl).toBeDefined();

  const refInput = container.querySelector<HTMLInputElement>("#generate-reference-query")!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(refInput, "分析報表");
    refInput.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await waitFor(() => (container.textContent ?? "").includes("參考小工具 1"));

  const refSearchUrl = searchGets.find((u) => u.includes("purpose=reference"));
  expect(refSearchUrl).toBeDefined();
});

test("GEN-006: a reference tick with no text and no diagram keeps submit disabled", async () => {
  stubSession({
    features: { generate_skill: true },
    failures: [],
    referenceSearch: {
      query: "分析報表",
      result: {
        query: "分析報表",
        results: [REFERENCE_HIT(1)],
        total: 1,
        limit: 20,
        truncated: false,
        degraded: false,
        partial_index: false,
        filtered_out: false,
        no_results: false,
      },
    },
  });
  await render();
  await submitSearch("沒有人做過的事");

  await act(async () => {
    const textarea = container.querySelector("#generate-task")!;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    setter.call(textarea, "");
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });

  const refInput = container.querySelector<HTMLInputElement>("#generate-reference-query")!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(refInput, "分析報表");
    refInput.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await waitFor(() => (container.textContent ?? "").includes("參考小工具 1"));

  await act(async () => {
    Array.from(container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'))
      .find((c) => c.closest("li")?.textContent?.includes("參考小工具 1"))!
      .click();
  });

  const submitBtn = Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent === "生成一個小工具",
  )!;
  expect(submitBtn.disabled).toBe(true);

  const why = container.querySelector("#generate-why-disabled")!;
  expect(why, "停用的生成按鈕旁邊沒有任何一句話說為什麼（§2.4）").not.toBeNull();
  expect(why.textContent).toContain("任務描述與流程圖至少要有一個");
  expect(submitBtn.getAttribute("aria-describedby")).toBe("generate-why-disabled");
  expect(why.closest("details"), "§2.10 第 5 項：停用理由不得折疊").toBeNull();
});

test("GEN-008: the cost basis names the diagram and reference measurements", async () => {
  stubSession({ features: { generate_skill: true } });
  await render();
  await submitSearch("沒有人做過的事");

  const text = container.textContent ?? "";
  expect(text).toContain("帶流程圖與帶參考各實測一次");
  expect(text).toContain("US$0.0039");
  expect(text).toContain("US$0.0040");
  expect(text).toContain("一次不是分布");
});

test("IA-5: a visitor is told what login buys, not sent to a page they cannot open", async () => {
  vi.stubGlobal("fetch", (input: string) => {
    const path = String(input)
      .replace(/^https?:\/\/[^/]+/, "")
      .split("?")[0];
    if (path === "/me") {
      return Promise.resolve(
        new Response(JSON.stringify({ error: "no session" }), { status: 401 }),
      );
    }
    if (path.startsWith("/api/skills/search")) {
      return Promise.resolve(new Response(JSON.stringify(NO_RESULTS), { status: 200 }));
    }
    return Promise.resolve(new Response(JSON.stringify({ skills: [] }), { status: 200 }));
  });
  await render();
  await submitSearch("沒有人做過的事");

  const text = container.textContent ?? "";
  expect(text).toContain("登入後可以把它匯入");
  expect(text).not.toContain("直接匯入它");
});

const ALLOWANCE = {
  remaining_today: 7,
  remaining_window: 18,
  window_resets_at: "2099-01-01T00:00:00Z",
  limits: { daily: 10, window: 20, window_days: 30 },
};

test.each([
  ["an enforced allowance", ALLOWANCE, true],
  ["no allowance in this deployment", undefined, false],
  ["a malformed allowance reply", { skills: [] }, false],
])(
  "GEN-008: the form states the free allowance only when it is read: %s",
  async (_name, allowance, shown) => {
    stubSession({ features: { generate_skill: true }, allowance });
    await render();
    await act(async () => {
      await router.navigate({ to: "/", search: { q: "寫一個摘要器" } });
    });
    await waitFor(() => container.querySelector("#generate-task") !== null);
    await waitFor(() => (container.textContent ?? "").includes("預估成本"));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

    const text = container.textContent ?? "";
    expect(text.includes("今天還能生成 7 次（每天 10 次）；這 30 天內還有 18 次（共 20 次）")).toBe(
      shown,
    );
    expect(text.includes("免費生成額度")).toBe(shown);
  },
);

test("an over-long task and a refused diagram mark their own fields until replaced", async () => {
  stubSession({ features: { generate_skill: true } });
  await render();
  await submitSearch("沒有人做過的事");
  const describe = (el: Element) =>
    (el.getAttribute("aria-describedby") ?? "")
      .split(" ")
      .map((id) => document.getElementById(id)?.textContent ?? "")
      .join(" ");

  const task = container.querySelector<HTMLTextAreaElement>("#generate-task")!;
  const write = async (value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
        task,
        value,
      );
      task.dispatchEvent(new Event("input", { bubbles: true }));
    });
  await write("字".repeat(4001));
  expect(task.getAttribute("aria-invalid")).toBe("true");
  expect(describe(task)).toBe("4,001 / 4,000 字——超過了，送出會被伺服器擋下");
  await write("字".repeat(4000));
  expect(task.getAttribute("aria-invalid")).toBe("false");

  const file = container.querySelector<HTMLInputElement>("#generate-diagram-file")!;
  const note = container.querySelector("#generate-diagram-note")!.textContent!;
  const choose = async (picked: File) =>
    act(async () => {
      Object.defineProperty(file, "files", { value: [picked], configurable: true });
      file.dispatchEvent(new Event("change", { bubbles: true }));
    });
  await choose(new File(["x"], "spec.pdf", { type: "application/pdf" }));
  expect(file.getAttribute("aria-invalid")).toBe("true");
  expect(describe(file)).toBe(`流程圖只收 PNG、JPEG 或 WebP。 ${note}`);
  await choose(new File(["x"], "flow.png", { type: "image/png" }));
  await waitFor(() => (container.textContent ?? "").includes("flow.png"));
  expect(file.getAttribute("aria-invalid")).toBe("false");
  expect(describe(file)).toBe(note);
});

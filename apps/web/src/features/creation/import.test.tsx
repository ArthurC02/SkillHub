import { StrictMode, act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { onlineManager, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { queryClient } from "../../core/api/queryClient";
import { ImportSkill } from "./import/ImportSkill.page";
import { DEFAULT_WAIT_MS, pollUntil } from "../../testing/poll";
import {
  ME as SESSION,
  IMPORT_LIMITS,
  SKILL,
  SKILL_B,
  VERSION,
} from "../../testing/fixtures/platform";
import { queryKeys } from "../../core/api/queryKeys";

let container: HTMLDivElement;
let root: Root;
const scrollIntoView = HTMLElement.prototype.scrollIntoView;

beforeEach(() => {
  HTMLElement.prototype.scrollIntoView = vi.fn();
  queryClient.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container.remove();
  vi.unstubAllGlobals();
  if (scrollIntoView) HTMLElement.prototype.scrollIntoView = scrollIntoView;
  else delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
});

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    params,
    children,
    target,
    rel,
  }: {
    to: string;
    params?: Record<string, string>;
    children?: unknown;
    target?: string;
    rel?: string;
  }) => (
    <a
      href={Object.entries(params ?? {}).reduce((acc, [k, v]) => acc.replace(`$${k}`, v), to)}
      target={target}
      rel={rel}
    >
      {children as never}
    </a>
  ),
}));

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
  await waitFor(settled);
}

function waitFor(done: () => boolean, timeoutMs = DEFAULT_WAIT_MS) {
  return pollUntil(done, () => container.textContent, timeoutMs);
}

const text = () => container.textContent ?? "";

const ME = { ...SESSION, email: "a@b.c", display_name: "a" };
test("the import workspace separates source rules from the intake controls", async () => {
  vi.stubGlobal("fetch", (input: string) => {
    const path = String(input);
    if (path.endsWith("/me")) return json(ME);
    if (path.endsWith("/skills/import/limits")) return json(IMPORT_LIMITS);
    return json({ error: "not found" }, 404);
  });
  await render(<ImportSkill />, () => text().includes("開始匯入"));

  const workspace = container.querySelector(".import-workspace");
  expect(workspace).not.toBeNull();
  expect(workspace!.querySelector(":scope > .import-rules")).not.toBeNull();
  expect(workspace!.querySelector(":scope > .import-source")).not.toBeNull();
});

test("a failed rules reread hides cached deployment limits and prevents imports", async () => {
  queryClient.setQueryData(queryKeys.skills.importLimits, IMPORT_LIMITS);
  const writes = vi.fn();
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    if (String(input).endsWith("/me")) return json(ME);
    if (init?.method === "POST") writes();
    return json({ error: "service unavailable" }, 503);
  });
  await render(<ImportSkill />, () => text().includes("無法讀取匯入限制"));
  expect(text()).not.toContain("zip 最大 10 MB");
  expect(text()).not.toContain("來源限 github.com");
  expect(text()).not.toContain("正在讀取匯入限制…");
  expect(container.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
  await act(async () => {
    container
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(writes).not.toHaveBeenCalled();
});

test("a paused rules reread withholds cached limits and explains the connection wait", async () => {
  queryClient.setQueryData(queryKeys.me, ME);
  queryClient.setQueryData(queryKeys.skills.importLimits, IMPORT_LIMITS);
  vi.stubGlobal("fetch", vi.fn());
  onlineManager.setOnline(false);
  try {
    await render(
      <ImportSkill />,
      () => queryClient.getQueryState(queryKeys.skills.importLimits)?.fetchStatus === "paused",
    );
    expect(text()).not.toContain("zip 最大 10 MB");
    expect(text()).toContain("等待連線以讀取匯入限制…");
    expect(container.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(
      true,
    );
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    await queryClient.cancelQueries();
    onlineManager.setOnline(true);
  }
});

async function submitURL(url = "https://github.com/example/skill") {
  await render(
    <ImportSkill />,
    () =>
      container.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled === false &&
      queryClient.getQueryState(queryKeys.me)?.status === "success",
  );
  const input = container.querySelector<HTMLInputElement>('input[type="url"]')!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.bind(
      input,
    );
    setter(url);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    container
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

test("a URL outside the allowed hosts is not sent and the page says why", async () => {
  const posts: string[] = [];
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const path = typeof input === "string" ? input : String(input);
    if (path.endsWith("/me")) return json(ME);
    if (path.endsWith("/skills/import/limits")) return json(IMPORT_LIMITS);
    if (init?.method === "POST") posts.push(path);
    return json({ error: "not found" }, 404);
  });

  await submitURL("https://example.com/skill.zip");
  await waitFor(() => text().includes("example.com 不在允許的來源"));
  expect(container.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
  expect(posts).toEqual([]);
});

test("an upload-only deployment explains the unavailable URL path and still completes a zip import", async () => {
  const posts: { path: string; body: BodyInit | null | undefined }[] = [];
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const path = String(input);
    if (path.endsWith("/me")) return json(ME);
    if (path.endsWith("/skills/import/limits"))
      return json({ ...IMPORT_LIMITS, allowed_hosts: [] });
    if (init?.method === "POST") {
      posts.push({ path, body: init.body });
      return json(PLUGIN_IMPORT, 201);
    }
    return json({ error: "not found" }, 404);
  });
  await render(
    <ImportSkill />,
    () =>
      text().includes("zip 最大") && queryClient.getQueryState(queryKeys.me)?.status === "success",
  );
  expect(container.querySelector(".import-rules")?.textContent).toContain(
    "這個部署不接受網址匯入，請改用上傳 zip。",
  );
  expect(container.querySelector("#import-refusal")?.textContent ?? "").toContain(
    "這個部署不接受網址匯入，請改用上傳 zip。",
  );
  expect(text()).not.toContain("來源限 ，");
  expect(container.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
  await act(async () => {
    container
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(posts).toEqual([]);

  await act(async () =>
    container.querySelectorAll<HTMLInputElement>('input[type="radio"]')[1].click(),
  );
  const fileInput = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  const file = new File(["zip bytes"], "skill.zip", { type: "application/zip" });
  await act(async () => {
    Object.defineProperty(fileInput, "files", { configurable: true, value: [file] });
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(container.querySelector("#import-refusal")).toBeNull();
  expect(container.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(false);
  await act(async () => {
    container
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await waitFor(() => text().includes("匯入完成"));
  expect(posts).toEqual([{ path: "/skills/import/upload", body: file }]);
});

test.each([
  ["credentials", "https://reader:sample-pass@github.com/example/skill", "請移除網址中的帳號密碼"],
  ["query", "https://github.com/example/skill?token=private-token", "請移除網址中 ? 後的查詢字串"],
  ["fragment", "https://github.com/example/skill#private-anchor", "請移除網址中 # 後的錨點"],
])(
  "an import URL with %s stays editable and describes its correction",
  async (_, badURL, reason) => {
    const posts: string[] = [];
    vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
      const path = String(input);
      if (path.endsWith("/me")) return json(ME);
      if (path.endsWith("/skills/import/limits")) return json(IMPORT_LIMITS);
      if (init?.method === "POST") {
        posts.push(JSON.parse(String(init.body)).url);
        return json(PLUGIN_IMPORT, 201);
      }
      return json({ error: "not found" }, 404);
    });
    await submitURL(badURL);
    const input = container.querySelector<HTMLInputElement>('input[type="url"]')!;
    expect(input.value).toBe(badURL);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe("import-refusal");
    expect(container.querySelector("#import-refusal")?.textContent).toContain(reason);
    expect(container.querySelector("#import-refusal")?.textContent).not.toMatch(
      /sample-pass|private-token|private-anchor/,
    );
    expect(queryClient.getMutationCache().getAll()).toHaveLength(0);
    expect(posts).toEqual([]);
    const corrected = "https://github.com/example/corrected";
    await act(async () => {
      input.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        input,
        corrected,
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(input.getAttribute("aria-invalid")).toBeNull();
    expect(input.getAttribute("aria-describedby")).toBeNull();
    expect(container.querySelector("#import-refusal")).toBeNull();
    expect(document.activeElement).toBe(input);
    await act(async () => {
      container
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await waitFor(() => text().includes("匯入完成"));
    expect(posts).toEqual([corrected]);
  },
);

test("an oversized import zip describes the correction on its file input", async () => {
  vi.stubGlobal("fetch", (input: string) => {
    if (String(input).endsWith("/me")) return json(ME);
    if (String(input).endsWith("/skills/import/limits")) return json(IMPORT_LIMITS);
    return json({ error: "not found" }, 404);
  });
  await render(
    <ImportSkill />,
    () => container.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled === false,
  );
  await act(async () =>
    container
      .querySelector<HTMLInputElement>(
        'input[type="radio"][name="skill-import-source"]:not(:checked)',
      )!
      .click(),
  );
  const file = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  await act(async () => {
    Object.defineProperty(file, "files", {
      configurable: true,
      value: [new File([new Uint8Array(IMPORT_LIMITS.max_zip_bytes + 1)], "oversized.zip")],
    });
    file.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(file.getAttribute("aria-invalid")).toBe("true");
  expect(file.getAttribute("aria-describedby")).toBe("import-refusal");
  expect(container.querySelector("#import-refusal")?.textContent).toContain("超過 zip 上限");
  expect(container.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
});

test("04 丙-150(a): a session that expired mid-import says 需要登入, not the raw server string", async () => {
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const path = typeof input === "string" ? input : String(input);
    if (path.endsWith("/me")) return json(ME);
    if (path.endsWith("/skills/import/limits")) return json(IMPORT_LIMITS);
    if (init?.method === "POST") return json({ error: "not authenticated" }, 401);
    return json({ error: "not found" }, 404);
  });

  await submitURL();
  await waitFor(() => text().includes("需要登入"));

  expect(text()).not.toContain("not authenticated");
});

test("04 丙-150(a): a 400 (bad zip / unreachable URL) gets the page's own sentence", async () => {
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const path = typeof input === "string" ? input : String(input);
    if (path.endsWith("/me")) return json(ME);
    if (path.endsWith("/skills/import/limits")) return json(IMPORT_LIMITS);
    if (init?.method === "POST") return json({ error: "bad request" }, 400);
    return json({ error: "not found" }, 404);
  });

  await submitURL();
  await waitFor(() => text().includes("這個檔案不是可用的 zip 套件，或網址抓不到內容。"));
});

test.each([
  [400, "來源回應 HTTP 404，沒有取得檔案。"],
  [429, "太多請求了，請在 12 秒後再試。"],
])("an import refused with %i shows the server's reason %s", async (status, reason) => {
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const path = typeof input === "string" ? input : String(input);
    if (path.endsWith("/me")) return json(ME);
    if (path.endsWith("/skills/import/limits")) return json(IMPORT_LIMITS);
    if (init?.method === "POST") return json({ error: reason }, status);
    return json({ error: "not found" }, 404);
  });

  await submitURL();
  await waitFor(() => text().includes(reason));
  expect(text()).not.toContain("這個檔案不是可用的 zip 套件");
});

test("a 413 (file too large) gets its own sentence", async () => {
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const path = typeof input === "string" ? input : String(input);
    if (path.endsWith("/me")) return json(ME);
    if (path.endsWith("/skills/import/limits")) return json(IMPORT_LIMITS);
    if (init?.method === "POST") return json({ error: "payload too large" }, 413);
    return json({ error: "not found" }, 404);
  });

  await submitURL();
  await waitFor(() => text().includes("檔案超過上限。"));
});

test("an unclassified server error keeps the import outcome uncertain and offers a separate Library check", async () => {
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const path = typeof input === "string" ? input : String(input);
    if (path.endsWith("/me")) return json(ME);
    if (path.endsWith("/skills/import/limits")) return json(IMPORT_LIMITS);
    if (init?.method === "POST") return json({ error: "internal error" }, 500);
    return json({ error: "not found" }, 404);
  });

  await submitURL();
  await waitFor(() => container.querySelector('[aria-label="匯入結果"]') !== null);
  expect(text()).toContain("匯入結果尚未確認");
  expect(container.querySelector('[aria-label="匯入結果"]')).toBe(document.activeElement);
  expect(container.querySelector('a[href="/library"]')?.getAttribute("target")).toBe("_blank");
  expect(text()).not.toContain("這個工作區沒有新增任何小工具");

  expect(text()).not.toContain("internal error");
});

test("a zip source without a file does not start an import attempt", async () => {
  vi.stubGlobal("fetch", (input: string) =>
    String(input).endsWith("/me") ? json(ME) : json(IMPORT_LIMITS),
  );
  await render(
    <ImportSkill />,
    () => container.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled === false,
  );
  await act(async () =>
    container.querySelectorAll<HTMLInputElement>('input[type="radio"]')[1].click(),
  );
  expect(container.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
  expect(container.querySelector("#import-refusal")?.textContent).toBe(
    "請先選擇要匯入的 zip 套件。",
  );
  await act(async () => {
    container
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(queryClient.getMutationCache().getAll()).toHaveLength(0);
  expect(container.querySelector('[aria-label="匯入結果"]')).toBeNull();
});

test("an empty import zip is explained locally without starting an import attempt", async () => {
  const writes = vi.fn();
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    if (String(input).endsWith("/me")) return json(ME);
    if (init?.method === "POST") writes();
    return json(IMPORT_LIMITS);
  });
  await render(
    <ImportSkill />,
    () => container.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled === false,
  );
  await act(async () =>
    container.querySelectorAll<HTMLInputElement>('input[type="radio"]')[1].click(),
  );
  const file = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  await act(async () => {
    Object.defineProperty(file, "files", {
      configurable: true,
      value: [new File([], "empty.zip")],
    });
    file.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(container.querySelector("#import-refusal")?.textContent).toBe(
    "empty.zip 是空檔案，請重新選擇有內容的 zip 套件。沒有送出。",
  );
  expect(file.getAttribute("aria-invalid")).toBe("true");
  expect(file.getAttribute("aria-describedby")).toBe("import-refusal");
  expect(file.disabled).toBe(false);
  expect(container.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
  await act(async () =>
    container
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  expect(writes).not.toHaveBeenCalled();
  expect(queryClient.getMutationCache().getAll()).toHaveLength(0);
});

test("04 丙-152: a 422 renders every refused folder's real Chinese finding messages and codes", async () => {
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const path = typeof input === "string" ? input : String(input);
    if (path.endsWith("/me")) return json(ME);
    if (path.endsWith("/skills/import/limits")) return json(IMPORT_LIMITS);
    if (init?.method === "POST")
      return json(
        {
          shape: "plugin",
          plugin: { name: "all-bad" },
          skills: [],
          refused: [
            {
              path: "skills/one",
              findings: {
                errors: [
                  {
                    severity: "error",
                    code: "skill-md-missing",
                    path: "SKILL.md",
                    message: "套件根目錄找不到 SKILL.md",
                  },
                ],
                warnings: [],
                infos: [],
              },
            },
            {
              path: "skills/two",
              findings: {
                errors: [
                  {
                    severity: "error",
                    code: "name-invalid",
                    path: "SKILL.md",
                    message: "name 只能使用小寫英文字母、數字與單一連字號",
                  },
                ],
                warnings: [],
                infos: [],
              },
            },
          ],
          excluded_components: [],
        },
        422,
      );
    return json({ error: "not found" }, 404);
  });

  await submitURL();
  await waitFor(() => text().includes("套件根目錄找不到 SKILL.md"));

  expect(text()).toContain("skill-md-missing");
  expect(text()).toContain("skills/one");
  expect(text()).toContain("name 只能使用小寫英文字母、數字與單一連字號");
  expect(text()).toContain("name-invalid");
  expect(text()).toContain("skills/two");
});

const PLUGIN_IMPORT = {
  shape: "plugin",
  plugin: { name: "desk-tools", version: "1.4.0" },
  skills: [
    {
      path: "skills/tidy-notes",
      skill_id: SKILL,
      version_id: VERSION,
      version_number: 1,
      content_hash: "h1",
      duplicate: false,
      findings: { errors: [], warnings: [], infos: [] },
    },
    {
      path: "skills/split-csv",
      skill_id: SKILL_B,
      version_id: "99999999-2222-4222-8222-222222222222",
      version_number: 1,
      content_hash: "h2",
      duplicate: false,
      findings: { errors: [], warnings: [], infos: [] },
    },
  ],
  refused: [],
  excluded_components: [
    {
      severity: "info",
      code: "plugin-component",
      path: "mcp.json",
      message: "這個 Plugin 宣告了 MCP server。",
    },
  ],
};

function stubImport(body: unknown) {
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const path = typeof input === "string" ? input : String(input);
    if (path.endsWith("/me")) return json(ME);
    if (path.endsWith("/skills/import/limits")) return json(IMPORT_LIMITS);
    if (init?.method === "POST") return json(body, 201);
    return json({ error: "not found" }, 404);
  });
}

test.each([
  [201, "匯入結果尚未確認"],
  [422, "這次匯入未被接受，但無法讀取完整檢查細節。請檢查來源後再送出。"],
])(
  "a contradictory single-skill %i reply keeps the source and avoids a false conclusion",
  async (status, message) => {
    const posts = vi.fn();
    const body = {
      ...PLUGIN_IMPORT,
      shape: "skill",
      plugin: undefined,
      ...(status === 422
        ? {
            skills: [],
            refused: ["first", "second"].map((path) => ({
              path,
              findings: {
                errors: [
                  {
                    severity: "error",
                    code: "skill-md-missing",
                    message: "套件根目錄找不到 SKILL.md",
                  },
                ],
                warnings: [],
                infos: [],
              },
            })),
          }
        : {}),
    };
    vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
      if (String(input).endsWith("/me")) return json(ME);
      if (String(input).endsWith("/skills/import/limits")) return json(IMPORT_LIMITS);
      if (init?.method === "POST") {
        posts();
        return json(body, status);
      }
      return json({ error: "not found" }, 404);
    });
    await submitURL();
    await waitFor(() => text().includes(message));
    expect(container.querySelector<HTMLInputElement>('input[type="url"]')?.value).toBe(
      "https://github.com/example/skill",
    );
    expect(container.querySelector('[aria-label="匯入結果"]')).toBe(document.activeElement);
    expect(text()).not.toContain("匯入完成");
    expect(text()).not.toContain("這個工作區沒有新增任何小工具");
    expect(text()).not.toContain("套件根目錄找不到 SKILL.md");
    expect(posts).toHaveBeenCalledTimes(1);
  },
);

test("a Plugin import hands every imported 小工具 to its exact immutable version", async () => {
  stubImport(PLUGIN_IMPORT);

  await submitURL();
  await waitFor(() => text().includes("匯入完成"));

  expect(container.querySelector('[role="status"]')?.classList.contains("notice-success")).toBe(
    true,
  );
  expect(text()).toContain("skills/tidy-notes");
  expect(text()).toContain("skills/split-csv");
  const links = [...container.querySelectorAll("a")].map((a) => a.getAttribute("href"));
  expect(links, "每個小工具都要連到剛匯入的精確版本，不能退回可能已改變的小工具總覽").toEqual(
    expect.arrayContaining([
      `/skills/${SKILL}/versions/${VERSION}`,
      `/skills/${SKILL_B}/versions/99999999-2222-4222-8222-222222222222`,
    ]),
  );
});

test("a Plugin import says what a download of one 小工具 actually hands over", async () => {
  stubImport(PLUGIN_IMPORT);

  await submitURL();
  await waitFor(() => text().includes("匯入完成"));

  const compact = text().replace(/\s+/g, "");
  expect(compact).toContain("只安裝該小工具自己的目錄");
  expect(
    compact,
    "平台從不交出儲存的那一份套件：試跑只安裝該小工具的目錄，下載只有單一小工具的可攜套件",
  ).not.toContain("拿到的是整個Plugin");
});

test("a Plugin import discloses the components it did not import", async () => {
  stubImport(PLUGIN_IMPORT);

  await submitURL();
  await waitFor(() => text().includes("匯入完成"));

  expect(text()).toContain("mcp.json");
  expect(text()).toContain("plugin-component");
});

test("one refused folder does not hide the 小工具s that did come in", async () => {
  stubImport({
    ...PLUGIN_IMPORT,
    skills: [PLUGIN_IMPORT.skills[0]],
    refused: [
      {
        path: "skills/broken",
        findings: {
          errors: [
            {
              severity: "error",
              code: "skill-md-missing",
              path: "SKILL.md",
              message: "套件根目錄找不到 SKILL.md",
            },
          ],
          warnings: [],
          infos: [],
        },
      },
    ],
  });

  await submitURL();
  await waitFor(() => text().includes("匯入完成"));

  expect(text()).toContain("skills/tidy-notes");
  expect(text()).toContain("skills/broken");
  expect(text()).toContain("skill-md-missing");
});

test("a refused root package has a named heading before its findings", async () => {
  stubImport({
    ...PLUGIN_IMPORT,
    refused: [
      {
        path: "",
        findings: {
          errors: [
            { severity: "error", code: "name-missing", message: "frontmatter 欄位 name 為必填" },
          ],
          warnings: [],
          infos: [],
        },
      },
    ],
  });
  await submitURL();
  await waitFor(() => text().includes("沒進來的小工具"));
  const rootHeading = Array.from(container.querySelectorAll("h3")).find(
    (heading) => heading.textContent === "套件根目錄",
  );
  expect(rootHeading).toBeDefined();
  expect(rootHeading?.parentElement?.querySelector("h4")?.textContent).toBe("阻擋錯誤（1）");
});

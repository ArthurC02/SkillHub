import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { SignInAction } from "./SignIn";
import { StartGithubLoginReturnToMaxBytes } from "@skillhub/api-client-ts/limits";
import { DEFAULT_WAIT_MS, pollUntil } from "../../testing/poll";

let container: HTMLDivElement;
let root: Root | undefined;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container.remove();
  delete window.__SKILLHUB_DEV_LOGIN__;
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

async function mount(forms = 1) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root = createRoot(container);
    root.render(
      <QueryClientProvider client={qc}>
        {Array.from({ length: forms }, (_, i) => (
          <SignInAction key={i} />
        ))}
      </QueryClientProvider>,
    );
  });
}

const offlineBox = () => container.querySelector<HTMLInputElement>("form input");
const githubLink = () =>
  [...container.querySelectorAll("a")].find((a) => a.textContent?.includes("GitHub"));
const alertText = () => container.querySelector('[role="alert"]')?.textContent ?? "";

async function submit() {
  await act(async () => {
    container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true }));
  });
}

function waitFor(done: () => boolean, timeoutMs = DEFAULT_WAIT_MS) {
  return pollUntil(done, () => container.textContent, timeoutMs);
}

test("without the injected flag it offers GitHub and no offline form", async () => {
  await mount();
  expect(githubLink()).toBeTruthy();
  expect(offlineBox()).toBeNull();
});

test("GitHub login resumes the current task, including query and fragment", async () => {
  window.history.replaceState(null, "", "/skills/one?version=v1&q=task#copy");
  await mount();
  const login = new URL(githubLink()!.href);
  expect(login.pathname).toBe("/auth/github/login");
  expect(login.searchParams.get("return_to")).toBe("/skills/one?version=v1&q=task#copy");
});

test.each(["click", "auxclick"])(
  "%s uses the location at activation after a same-page search",
  async (eventName) => {
    window.history.replaceState(null, "", "/skills?q=old");
    await mount();
    window.history.pushState(null, "", "/skills?q=new#results");
    const link = githubLink()!;
    link.addEventListener(eventName, (event) => event.preventDefault());
    await act(async () => {
      link.dispatchEvent(
        new MouseEvent(eventName, {
          bubbles: true,
          cancelable: true,
          button: eventName === "auxclick" ? 1 : 0,
        }),
      );
    });
    expect(new URL(link.href).searchParams.get("return_to")).toBe("/skills?q=new#results");
  },
);

test.each([
  [StartGithubLoginReturnToMaxBytes, true],
  [StartGithubLoginReturnToMaxBytes + 1, false],
])("a %i-byte task URL respects the contract boundary", async (length, keepQuery) => {
  const path = "/skills";
  const location = path + "?q=" + "a".repeat(length - path.length - 3);
  window.history.replaceState(null, "", location);
  await mount();
  expect(new URL(githubLink()!.href).searchParams.get("return_to")).toBe(
    keepQuery ? location : path,
  );
});

test("with the flag it offers offline sign-in and drops the GitHub link", async () => {
  window.__SKILLHUB_DEV_LOGIN__ = true;
  await mount();
  expect(offlineBox()).toBeTruthy();
  expect(githubLink()).toBeUndefined();
});

test("it defaults to the identity that can actually run the curated catalogue", async () => {
  window.__SKILLHUB_DEV_LOGIN__ = true;
  await mount();
  expect(offlineBox()?.value).toBe("seed-importer");
  const label = container.querySelector<HTMLLabelElement>(`label[for="${offlineBox()!.id}"]`);
  expect(label?.textContent ?? "").toContain("開發登入名稱");
});

test.each(["", "   "])(
  "a blank development identity %j stays in the form without signing into another account",
  async (value) => {
    window.__SKILLHUB_DEV_LOGIN__ = true;
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("unavailable", { status: 500 }));
    await mount();
    const box = offlineBox()!;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setValue.call(box, value);
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await submit();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(alertText()).toBe("請輸入開發登入名稱。");
    expect(box.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(box.getAttribute("aria-describedby")!)?.textContent).toBe(
      "請輸入開發登入名稱。",
    );
    expect(document.activeElement).toBe(box);
  },
);

test("a pending development sign-in keeps its identity and refuses another submission until it settles", async () => {
  window.__SKILLHUB_DEV_LOGIN__ = true;
  let finish!: (response: Response) => void;
  const response = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  const fetchMock = vi.spyOn(globalThis, "fetch").mockReturnValue(response);
  await mount();
  await submit();
  await waitFor(() => container.querySelector("button")?.disabled === true);
  expect(offlineBox()?.disabled).toBe(true);
  expect(container.querySelector("button")?.textContent).toBe("登入中…");
  await submit();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await act(async () => finish(new Response("unavailable", { status: 500 })));
  await waitFor(() => alertText() !== "");
  expect(offlineBox()?.disabled).toBe(false);
  expect(offlineBox()?.value).toBe("seed-importer");
  expect(container.querySelector("button")?.textContent).toBe("登入");
});

test("two offline forms on one page each label their own box", async () => {
  window.__SKILLHUB_DEV_LOGIN__ = true;
  await mount(2);
  const pairs = [...container.querySelectorAll("form")].map((form) => ({
    labelFor: form.querySelector("label")!.htmlFor,
    boxId: form.querySelector("input")!.id,
  }));
  expect(pairs).toHaveLength(2);
  expect(
    pairs.map((p) => p.labelFor === p.boxId),
    "a label points at a box in another form",
  ).toEqual([true, true]);
  expect(new Set(pairs.map((p) => p.boxId)).size, "the two boxes share one id").toBe(2);
});

test("submitting posts the typed name to the offline endpoint", async () => {
  window.__SKILLHUB_DEV_LOGIN__ = true;
  const fetchMock = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(new Response(null, { status: 204 }));
  await mount();

  const box = offlineBox()!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setValue.call(box, "someone-else");
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true }));
  });

  expect(fetchMock).toHaveBeenCalled();
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  expect(String(url)).toContain("/auth/dev/login");
  expect(init.method).toBe("POST");
  expect(String(init.body)).toContain("someone-else");
});

test("a refused sign-in says so instead of looking like nothing happened", async () => {
  window.__SKILLHUB_DEV_LOGIN__ = true;
  vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("nope", { status: 500 }));
  await mount();

  await submit();
  await waitFor(() => alertText() !== "");

  expect(alertText()).toContain("登入沒有成功，可以再試一次。");
});

test("丙-150 a 64-char name refused by the server says the number, not the raw body", async () => {
  window.__SKILLHUB_DEV_LOGIN__ = true;
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(JSON.stringify({ error: "使用者名稱最多 64 個字元" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    }),
  );
  await mount();

  await submit();
  await waitFor(() => alertText() !== "");

  expect(alertText()).toContain("使用者名稱最多 64 個字元。");
});

test("丙-155⑥ the offline name field caps input at 64 characters", async () => {
  window.__SKILLHUB_DEV_LOGIN__ = true;
  await mount();

  expect(offlineBox()?.maxLength).toBe(64);
});

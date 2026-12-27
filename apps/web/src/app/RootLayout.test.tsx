import { StrictMode, act, useLayoutEffect, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Outlet } from "@tanstack/react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useFeatureAvailability } from "../shared/featureAvailability";
import { RootLayout } from "./RootLayout";

function FeatureAvailabilityProbe() {
  const availability = useFeatureAvailability();
  return <div data-creation-available={availability.creation} />;
}

const mocks = vi.hoisted(() => ({
  creationExposed: false,
  generateExposed: false,
  outletTitle: "工作台",
  pathname: "/workspace",
  searchStr: "",
  invited: true,
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children, tabIndex }: { to: string; children: unknown; tabIndex?: number }) => (
    <a href={to} tabIndex={tabIndex}>
      {children as never}
    </a>
  ),
  Outlet: () => (
    <>
      <h1>{mocks.outletTitle}</h1>
      <FeatureAvailabilityProbe />
    </>
  ),
  useNavigate: () => () => Promise.resolve(),
  useRouterState: ({
    select,
  }: {
    select: (state: { location: { pathname: string; searchStr: string } }) => unknown;
  }) => select({ location: { pathname: mocks.pathname, searchStr: mocks.searchStr } }),
}));

vi.mock("../features/creation", () => ({
  useCreationEntryPoint: () => mocks.creationExposed,
  useGenerateEntryPoint: () => mocks.generateExposed,
}));

vi.mock("../core/session/me.service", () => ({
  useMe: () => ({ data: { display_name: "tester", invited: mocks.invited } }),
  useUninvited: () => mocks.invited === false,
  useSessionBoundary: () => undefined,
}));

vi.mock("./shell/AuthControls", () => ({
  AuthControls: () => <div data-auth-controls>tester</div>,
}));

vi.mock("./shell/CleanModeNotice", () => ({
  CleanModeNotice: () => null,
}));

vi.mock("./shell/FeedbackLauncher", () => ({
  FeedbackLauncher: () => null,
}));

vi.mock("../shared/ui/NavScrollCue", () => ({
  NavScrollCue: () => null,
}));

let container: HTMLDivElement;
let root: Root;
let originalHeaderClearance: string;

beforeEach(() => {
  mocks.generateExposed = false;
  mocks.creationExposed = false;
  mocks.outletTitle = "工作台";
  mocks.pathname = "/workspace";
  mocks.searchStr = "";
  document.title = "Skill Hub";
  originalHeaderClearance =
    document.documentElement.style.getPropertyValue("--app-header-clearance");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  document.documentElement.style.setProperty("--app-header-clearance", originalHeaderClearance);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function mockHeaderMeasurement() {
  let height = 65;
  let notify = () => {};
  const observe = vi.fn();
  const disconnect = vi.fn();
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    () => ({ height }) as DOMRect,
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        notify = callback;
      }
      observe = observe;
      disconnect = disconnect;
    },
  );
  return {
    observe,
    disconnect,
    resize(nextHeight: number) {
      height = nextHeight;
      notify();
    },
  };
}

async function renderShell() {
  await act(async () => {
    root = createRoot(container);
    root.render(
      <StrictMode>
        <RootLayout>
          <Outlet />
        </RootLayout>
      </StrictMode>,
    );
  });
}

test("the platform shell exposes stable places and hides Studio until generation is enabled", async () => {
  await renderShell();

  const nav = container.querySelector('nav[aria-label="主要導覽"]')!;
  expect(container.querySelector('[aria-label="目前 Workspace"]')?.textContent).toBe(
    "Workspacetester",
  );
  expect(nav.textContent).toContain("工作台");
  expect(nav.textContent).toContain("探索");
  expect(container.querySelector<HTMLAnchorElement>('header > a[href="/"]')).not.toBeNull();
  expect(nav.textContent).toContain("資產庫");
  expect(nav.querySelector('a[href="/library"]')).not.toBeNull();
  const activity = Array.from(nav.querySelectorAll("a")).find(
    (link) => link.textContent === "活動",
  );
  expect(activity?.getAttribute("href")).toBe("/activity");
  expect(nav.textContent).toContain("發佈");
  expect(nav.textContent).not.toContain("Studio");
  expect(nav.textContent).not.toContain("匯入小工具");
  expect(nav.textContent).not.toContain("測試題");
  expect(container.querySelector('form[role="search"]')).not.toBeNull();
});

test.each([
  [false, true],
  [true, false],
])(
  "an account whose invitation is %s is told about the invite-only actions: %s",
  async (invited, told) => {
    mocks.invited = invited;
    try {
      await renderShell();
      expect((container.textContent ?? "").includes("這個帳號還沒有封測邀請")).toBe(told);
    } finally {
      mocks.invited = true;
    }
  },
);

test("keyboard users can skip repeated navigation and the browser tab names the current page", async () => {
  await renderShell();

  const skip = container.querySelector<HTMLAnchorElement>('a[href="#main-content"]');
  const main = container.querySelector<HTMLElement>("main#main-content");
  expect(skip?.textContent).toBe("跳到主要內容");
  expect(main?.tabIndex).toBe(-1);
  expect(document.title).toBe("工作台 · Skill Hub");
});

test("the platform shell exposes Studio when generation is enabled", async () => {
  mocks.generateExposed = true;
  await renderShell();

  const studio = Array.from(container.querySelectorAll("nav a")).find(
    (link) => link.textContent === "Studio",
  );
  expect(studio?.getAttribute("href")).toBe("/workspace/creations");
  const links = container.querySelectorAll("a");
  expect(links).toHaveLength(10);
  for (const link of links) expect(link.getAttribute("tabindex")).toBe("0");
});

test.each([false, true])(
  "search-only navigation restores content focus while preserving a live control: %s",
  async (controlRetained) => {
    await renderShell();
    const main = container.querySelector("main")!;
    const input = container.querySelector("input")!;
    if (controlRetained) input.focus();
    else expect(document.activeElement).toBe(document.body);
    mocks.searchStr = "?view=all";
    await act(async () => {
      root.render(
        <StrictMode>
          <RootLayout>
            <Outlet />
          </RootLayout>
        </StrictMode>,
      );
    });
    expect(document.activeElement).toBe(controlRetained ? input : main);
  },
);

function FocusedDestination({ current, location }: { current: boolean; location: string }) {
  const destination = useRef<HTMLLIElement>(null);
  useLayoutEffect(() => destination.current?.focus(), [location]);
  return (
    <ul>
      <li ref={destination} tabIndex={-1} aria-current={current ? "location" : undefined}>
        {location}
      </li>
    </ul>
  );
}

test.each([false, true])(
  "page navigation preserves a destination explicitly identifying the current location: %s",
  async (current) => {
    await act(async () => {
      root = createRoot(container);
      root.render(
        <StrictMode>
          <RootLayout>
            <FocusedDestination current={current} location="原來的頁面" />
          </RootLayout>
        </StrictMode>,
      );
    });
    mocks.pathname = "/workspace/downloads";
    await act(async () => {
      root.render(
        <StrictMode>
          <RootLayout>
            <FocusedDestination current={current} location="這次交付紀錄" />
          </RootLayout>
        </StrictMode>,
      );
    });
    expect(document.activeElement).toBe(container.querySelector(current ? "li" : "main"));
  },
);

test("the platform shell keeps creation continuations closed until both gates are open", async () => {
  mocks.generateExposed = true;
  mocks.creationExposed = false;
  await renderShell();

  expect(
    container.querySelector("[data-creation-available]")?.getAttribute("data-creation-available"),
  ).toBe("false");
});

test("the platform shell opens creation continuations once both gates are open", async () => {
  mocks.generateExposed = true;
  mocks.creationExposed = true;
  await renderShell();

  expect(
    container.querySelector("[data-creation-available]")?.getAttribute("data-creation-available"),
  ).toBe("true");
});

test("Catalog owns its search instead of receiving a duplicate shell form", async () => {
  mocks.pathname = "/";
  await renderShell();

  expect(container.querySelector('form[role="search"]')).toBeNull();
});

test("the viewport keeps measured header clearance when its height changes", async () => {
  const measurement = mockHeaderMeasurement();
  await renderShell();

  expect(document.documentElement.style.getPropertyValue("--app-header-clearance")).toBe("73px");
  expect(measurement.observe).toHaveBeenLastCalledWith(container.querySelector("header"));
  await act(async () => measurement.resize(109));
  expect(document.documentElement.style.getPropertyValue("--app-header-clearance")).toBe("117px");
});

test("removing the shell stops header measurement and restores previous viewport clearance", async () => {
  document.documentElement.style.setProperty("--app-header-clearance", "17px");
  const measurement = mockHeaderMeasurement();
  await renderShell();
  expect(document.documentElement.style.getPropertyValue("--app-header-clearance")).toBe("73px");
  measurement.disconnect.mockClear();

  await act(async () => root.render(null));

  expect(measurement.disconnect).toHaveBeenCalledTimes(1);
  expect(document.documentElement.style.getPropertyValue("--app-header-clearance")).toBe("17px");
});

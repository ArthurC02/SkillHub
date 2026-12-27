import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type FocusEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { FeedbackLauncher } from "./shell/FeedbackLauncher";
import { AuthControls } from "./shell/AuthControls";
import { CleanModeNotice } from "./shell/CleanModeNotice";
import { BetaInviteNotice } from "./shell/BetaInviteNotice";
import { LoginFailureNotice } from "./shell/LoginFailureNotice";
import { NavScrollCue } from "../shared/ui/NavScrollCue";
import { useCreationEntryPoint, useGenerateEntryPoint } from "../features/creation";
import { useMe, useSessionBoundary } from "../core/session/me.service";
import { FeatureAvailabilityProvider } from "../shared/FeatureAvailabilityProvider";
import "./RootLayout.css";

const HEADER_SCROLL_GAP = 8;
const HEADER_CLEARANCE_PROPERTY = "--app-header-clearance";

function useHeaderClearance() {
  const headerRef = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    const viewportStyle = document.documentElement.style;
    const previousClearance = viewportStyle.getPropertyValue(HEADER_CLEARANCE_PROPERTY);
    const updateScrollPadding = () => {
      viewportStyle.setProperty(
        HEADER_CLEARANCE_PROPERTY,
        `${header.getBoundingClientRect().height + HEADER_SCROLL_GAP}px`,
      );
    };
    updateScrollPadding();
    const observer =
      typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(updateScrollPadding);
    observer?.observe(header);
    return () => {
      observer?.disconnect();
      viewportStyle.setProperty(HEADER_CLEARANCE_PROPERTY, previousClearance);
    };
  }, []);
  return headerRef;
}

function usePageTitle(pathname: string) {
  useEffect(() => {
    const main = document.querySelector("#main-content");
    if (!main) return;
    const updateTitle = () => {
      const heading = main.querySelector("h1")?.textContent?.trim();
      document.title = heading ? `${heading} · Skill Hub` : "Skill Hub";
    };
    updateTitle();
    const observer = new MutationObserver(updateTitle);
    observer.observe(main, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [pathname]);
}

function useContentFocus(pathname: string, searchStr: string) {
  const navigation = performance.getEntriesByType?.("navigation")[0] as
    PerformanceNavigationTiming | undefined;
  const previous = useRef({
    pathname: navigation?.type === "back_forward" ? undefined : pathname,
    searchStr,
  });
  useLayoutEffect(() => {
    const changedPage = previous.current.pathname !== pathname;
    const removedControl =
      previous.current.searchStr !== searchStr && document.activeElement === document.body;
    previous.current = { pathname, searchStr };
    if ((changedPage || removedControl) && !window.location.hash) {
      const main = document.getElementById("main-content");
      const active = document.activeElement;
      if (!main?.contains(active) || active?.getAttribute("aria-current") !== "location")
        main?.focus({ preventScroll: true });
    }
  }, [pathname, searchStr]);
}

function capturePointerFocus(pointerFocus: RefObject<boolean>) {
  pointerFocus.current = true;
  requestAnimationFrame(() => {
    pointerFocus.current = false;
  });
}

function revealFieldsetContext(target: HTMLElement, headerBottom: number) {
  const group = target.closest("fieldset");
  const groupBounds = group?.getBoundingClientRect();
  if (
    groupBounds &&
    groupBounds.height <= innerHeight - headerBottom - HEADER_SCROLL_GAP &&
    (groupBounds.top < headerBottom || groupBounds.bottom > innerHeight)
  ) {
    group?.scrollIntoView?.({ block: "start", inline: "nearest" });
  }
}

function revealContentControl(
  { target }: FocusEvent<HTMLElement>,
  pointerFocus: RefObject<boolean>,
) {
  if (pointerFocus.current) return;
  if (
    target instanceof HTMLElement &&
    target.matches("a, button, input, select, textarea, summary")
  ) {
    if (target instanceof HTMLAnchorElement) {
      target.scrollIntoView?.({ block: "nearest", inline: "nearest" });
      return;
    }
    requestAnimationFrame(() => {
      if (document.activeElement !== target || pointerFocus.current) return;
      const headerBottom =
        document.querySelector(".app-header")?.getBoundingClientRect().bottom ?? 0;
      revealFieldsetContext(target, headerBottom);
      const label =
        target instanceof HTMLInputElement ||
        target instanceof HTMLSelectElement ||
        target instanceof HTMLTextAreaElement
          ? target.labels?.[0]
          : undefined;
      const labelBounds = label?.getBoundingClientRect();
      if (labelBounds && labelBounds.height > 0 && labelBounds.top < headerBottom) {
        label?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
      }
      const bounds = target.getBoundingClientRect();
      if (bounds.top < headerBottom || bounds.bottom > innerHeight) {
        target.scrollIntoView?.({ block: "nearest", inline: "nearest" });
      }
    });
  }
}

export function RootLayout({ children }: { children: ReactNode }) {
  useSessionBoundary();
  const { pathname, searchStr = "" } = useRouterState({
    select: (s) => s.resolvedLocation ?? s.location,
  });
  const navigate = useNavigate();
  const me = useMe();
  const generateExposed = useGenerateEntryPoint();
  const creationExposed = useCreationEntryPoint();
  const [query, setQuery] = useState("");
  const headerRef = useHeaderClearance();
  const pointerFocus = useRef(false);
  usePageTitle(pathname);
  useContentFocus(pathname, searchStr);

  const search = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const q = query.trim();
    void navigate({ to: "/", search: q ? { q } : {} });
  };

  return (
    <FeatureAvailabilityProvider creation={generateExposed && creationExposed}>
      <div
        className="app-shell platform-shell"
        data-chat={pathname === "/workspace/creations" || undefined}
      >
        <a className="skip-link" href="#main-content" tabIndex={0}>
          跳到主要內容
        </a>
        <header className="app-header" ref={headerRef}>
          <Link to="/" className="app-title" tabIndex={0}>
            Skill Hub
          </Link>
          <AuthControls />
          {pathname !== "/" && (
            <form className="app-search" role="search" onSubmit={search}>
              <input
                type="search"
                aria-label="搜尋 Catalog"
                placeholder="搜尋小工具或描述任務"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              <button type="submit">搜尋</button>
            </form>
          )}
        </header>
        <div className="app-frame">
          <aside className="app-sidebar">
            <div
              className="app-sidebar-context app-sidebar-label"
              role="group"
              aria-label="目前 Workspace"
            >
              <span>Workspace</span>
              <span className="app-sidebar-context-name">
                {me.data?.display_name ?? "Skill Hub"}
              </span>
            </div>
            <nav className="app-nav" aria-label="主要導覽">
              <Link to="/workspace" activeOptions={{ exact: true }} tabIndex={0}>
                工作台
              </Link>
              <Link to="/" activeOptions={{ exact: true }} tabIndex={0}>
                探索
              </Link>
              <Link to="/library" tabIndex={0}>
                資產庫
              </Link>
              {generateExposed && (
                <Link to="/workspace/creations" tabIndex={0}>
                  Studio
                </Link>
              )}
              <Link to="/activity" tabIndex={0}>
                活動
              </Link>
              <Link to="/workspace/downloads" tabIndex={0}>
                發佈
              </Link>
              <NavScrollCue />
            </nav>
          </aside>
          <div className="app-content">
            <main
              id="main-content"
              tabIndex={-1}
              onPointerDownCapture={() => capturePointerFocus(pointerFocus)}
              onFocusCapture={(event) => revealContentControl(event, pointerFocus)}
            >
              <CleanModeNotice admin={pathname === "/admin" || pathname.startsWith("/admin/")} />
              <LoginFailureNotice />
              <BetaInviteNotice />
              {children}
            </main>
            <footer className="app-footer">
              <FeedbackLauncher pathname={pathname} />
              <p className="note">
                <Link to="/policy" tabIndex={0}>
                  資料保存政策
                </Link>
                {" ｜ "}
                <Link to="/workspace/account" tabIndex={0}>
                  帳號與刪除
                </Link>
              </p>
              <details className="note">
                <summary>Build 識別碼</summary>
                <code>{import.meta.env.VITE_BUILD_ID ?? "未由建置注入（本機開發）"}</code>
              </details>
            </footer>
          </div>
        </div>
      </div>
    </FeatureAvailabilityProvider>
  );
}

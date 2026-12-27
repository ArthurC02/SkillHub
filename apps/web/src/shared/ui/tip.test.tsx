import { StrictMode, act, type KeyboardEventHandler, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Tip } from "./Tip";

let container: HTMLDivElement;
let root: Root | undefined;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(async () => {
  if (root) {
    await act(async () => root?.unmount());
    root = undefined;
  }
  container.remove();
  vi.unstubAllGlobals();
});

async function mount(
  content: ReactNode = "試跑紀錄是資料庫裡的一個工作，由平台的 worker 消費；瀏覽器不在那條路徑上。",
  onKeyDown?: KeyboardEventHandler<HTMLDivElement>,
) {
  const nextRoot = createRoot(container);
  root = nextRoot;
  await act(async () => {
    nextRoot.render(
      <StrictMode>
        <div onKeyDown={onKeyDown}>
          可以關掉這一頁（平台在跑，不是你的瀏覽器）。
          <Tip anchor="為什麼可以關掉這一頁">{content}</Tip>
        </div>
      </StrictMode>,
    );
  });
}

test("Tip: 內容從一開始就在 DOM 裡，預設收合，按鈕說得出自己開了沒", async () => {
  await mount();
  const button = container.querySelector<HTMLButtonElement>("button.tip-trigger")!;
  const content = container.querySelector<HTMLElement>(".tip-content")!;

  expect(content, "內容不在 DOM 裡——那是 tooltip 的形狀，不是 disclosure").not.toBeNull();
  expect(content.hidden, "預設要收合").toBe(true);
  expect(content.tagName, "§4.7：內容是 <p>，行長的尺才看得到它").toBe("P");
  expect(content.parentElement?.closest("p, span"), "內容的祖先不可是 p 或 span").toBeNull();
  expect(content.getAttribute("data-role"), "D 類要戴 teaching 標記，預算機器才數得到").toBe(
    "teaching",
  );
  expect(button.getAttribute("aria-expanded")).toBe("false");
  expect(button.getAttribute("aria-controls"), "aria-controls 要指向內容的 id").toBe(content.id);
  expect(button.textContent?.trim(), "觸發鈕永遠帶可見文字（§2.13 第 4 條）").toBe(
    "為什麼可以關掉這一頁",
  );
  expect(button.getAttribute("title"), "不得是 title（§2.13 第 2 條）").toBeNull();
});

test("Tip: 點一下開、再點關；Esc 關掉而焦點留在按鈕上", async () => {
  await mount();
  const button = container.querySelector<HTMLButtonElement>("button.tip-trigger")!;
  const content = container.querySelector<HTMLElement>(".tip-content")!;

  await act(async () => button.click());
  expect(content.hidden).toBe(false);
  expect(button.getAttribute("aria-expanded")).toBe("true");

  await act(async () => button.click());
  expect(content.hidden).toBe(true);
  expect(button.getAttribute("aria-expanded")).toBe("false");

  await act(async () => button.click());
  button.focus();
  await act(async () => {
    button.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  expect(content.hidden, "Esc 要關").toBe(true);
  expect(document.activeElement, "關掉之後焦點不能跑掉").toBe(button);
});

test.each([
  { key: "Escape", closed: true, returnsFocus: true, bubbles: false },
  { key: "ArrowRight", closed: false, returnsFocus: false, bubbles: true },
])(
  "Tip: $key from a content link preserves the expected keyboard context",
  async ({ key, closed, returnsFocus, bubbles }) => {
    const parentKey = vi.fn();
    await mount(<a href="#run-trace">回到執行紀錄</a>, parentKey);
    const button = container.querySelector<HTMLButtonElement>("button.tip-trigger")!;
    const content = container.querySelector<HTMLElement>(".tip-content")!;
    const link = container.querySelector<HTMLAnchorElement>(".tip-content a")!;
    await act(async () => button.click());
    link.focus();
    await act(async () => {
      link.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    });

    expect(content.hidden).toBe(closed);
    expect(button.getAttribute("aria-expanded")).toBe(closed ? "false" : "true");
    expect(document.activeElement).toBe(returnsFocus ? button : link);
    expect(parentKey).toHaveBeenCalledTimes(bubbles ? 1 : 0);
  },
);

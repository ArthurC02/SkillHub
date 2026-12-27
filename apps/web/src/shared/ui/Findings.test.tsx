import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import type { CategorizedFindings } from "../../core/api/types";
import { Findings } from "./Findings";
import { Findings as PackageFindings } from "../../features/packaging/build/components/Findings";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const cases: Array<[string, CategorizedFindings, string | null]> = [
  ["empty", { errors: [], warnings: [], infos: [] }, null],
  [
    "error",
    {
      errors: [
        {
          severity: "error",
          code: "name-missing",
          path: "SKILL.md",
          message: "frontmatter 欄位 name 為必填",
        },
      ],
      warnings: [],
      infos: [],
    },
    "frontmatter 欄位 name 為必填",
  ],
  [
    "warning",
    {
      errors: [],
      warnings: [
        {
          severity: "warning",
          code: "spec-metadata-not-string-map",
          path: "SKILL.md",
          message: "metadata 不是一個映射；規格將它定義為「字串鍵對應字串值」的映射",
        },
      ],
      infos: [],
    },
    "metadata 不是一個映射；規格將它定義為「字串鍵對應字串值」的映射",
  ],
  [
    "info",
    {
      errors: [],
      warnings: [],
      infos: [
        {
          severity: "info",
          code: "external-url",
          message: "引用了 1 個 example.com 上的外部 URL：https://example.com/guide",
        },
      ],
    },
    "引用了 1 個 example.com 上的外部 URL：https://example.com/guide",
  ],
];

for (const view of ["shared", "packaging"] as const) {
  test.each(cases)(
    `${view} static inspection with %s findings keeps its limits visible`,
    async (_, findings, message) => {
      await act(async () =>
        root.render(
          view === "shared" ? (
            <Findings findings={findings} />
          ) : (
            <PackageFindings validation={{ ...findings, blocked: findings.errors.length > 0 }} />
          ),
        ),
      );
      const text = container.textContent ?? "";
      expect(text).toContain("平台沒有執行套件 Script");
      expect(text).toContain("不代表安全保證");
      const caveat = Array.from(container.querySelectorAll("strong")).find((element) =>
        element.textContent?.includes("不包含人工審查或簽章驗證"),
      );
      expect(caveat).toBeDefined();
      expect(caveat!.textContent).toBe(
        view === "shared"
          ? "靜態檢查不包含人工審查或簽章驗證；平台不為套件加上數位簽章，也不驗簽。"
          : "規格驗證不包含人工審查或簽章驗證。",
      );
      expect(caveat!.closest("details, [hidden]")).toBeNull();
      expect(text).not.toContain("MVP");
      expect(text).not.toContain("永遠不會有人");
      if (message) {
        expect(text).toContain(message);
        expect(text).not.toContain("沒有任何發現");
        expect(text).not.toContain("沒有產生任何發現");
      } else {
        expect(text).toContain(view === "shared" ? "沒有任何發現" : "沒有產生任何發現");
      }
    },
  );
}

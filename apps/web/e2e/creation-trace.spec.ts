import { expect, test } from "@playwright/test";
import AxeBuilder from "./axe";
import { stubPlatform } from "./stub";
import { ME } from "../src/testing/fixtures/platform";
import type { CreationSession } from "../src/features/creation/creation.service";
import type { CreationTracePage } from "../src/features/creation/creation-trace.model";

const ID = "44444444-4444-4444-8444-444444444444";
const SESSION: CreationSession = {
  id: ID,
  revision: 102,
  state: "cancelled",
  snapshot: {
    messages: [],
    brief: "整理輸入資料",
    brief_confirmed: false,
    acceptance_criteria: [],
    diagram_understanding: "",
    diagram_confirmed: false,
    references: [],
    pending_action: "",
    budget_credits: 500,
    reserved_credits: 0,
    usage_unknown: true,
    steps: 1,
    tool_calls: 0,
  },
  created_at: "2026-11-10T00:00:00Z",
  updated_at: "2026-11-10T00:01:00Z",
  expires_at: "2099-11-10T00:00:00Z",
  deadline: "2099-11-10T00:00:00Z",
};
function trace(after: number): CreationTracePage {
  return {
    session_id: ID,
    revision: 102,
    state: "cancelled",
    total_events: 101,
    history_complete: false,
    details_missing: 1,
    has_more: after === 0,
    next_after: after === 0 ? 100 : 102,
    events: Array.from({ length: after === 0 ? 100 : 1 }, (_, index) => ({
      revision: after === 0 ? index + 1 : 102,
      event_type: "attempt_settled",
      state: index === 0 ? null : "cancelled",
      occurred_at: "2026-11-10T00:00:00Z",
      ...(index === 0
        ? {}
        : {
            details: {
              schema_version: 1 as const,
              steps: 1,
              tool_calls: 0,
              known_cost_credits: 0,
              usage_unknown: true,
              model: {
                outcome: "confirm_diagram_interpretation" as const,
                requested_tool: "validate_draft" as const,
                duration_ms: null,
                cost_credits: null,
              },
            },
          }),
    })),
  };
}

for (const width of [375, 1280]) {
  test(`private creation trace can be read and recovered at ${width}px`, async ({ page }, info) => {
    await stubPlatform(page);
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(() =>
      Object.defineProperty(window, "EventSource", { value: undefined }),
    );
    await page.route("**/me", (route) =>
      route.fulfill({ json: { ...ME, features: { generate_skill: true, creation_skill: true } } }),
    );
    const reads: number[] = [],
      writes: string[] = [];
    let unreadable = false;
    await page.route("**/creation-sessions**", (route) => {
      const request = route.request(),
        url = new URL(request.url());
      if (request.method() !== "GET") writes.push(request.method());
      if (url.pathname.endsWith("/trace")) {
        const after = Number(url.searchParams.get("after"));
        reads.push(after);
        return route.fulfill({
          json: unreadable ? { ...trace(after), key: "canary-secret" } : trace(after),
        });
      }
      if (url.pathname.endsWith("/limits"))
        return route.fulfill({
          json: {
            min_budget_credits: 130,
            max_budget_credits: 6500,
            max_steps: 20,
            max_tool_calls: 10,
            call_timeout_seconds: 120,
            session_timeout_seconds: 3600,
            retention_seconds: 604800,
          },
        });
      return route.fulfill({ json: url.pathname.endsWith(ID) ? SESSION : [SESSION] });
    });
    await page.goto(`/workspace/creations?session=${ID}`);
    const toggle = page.locator("summary").filter({ hasText: /^步驟紀錄$/ });
    await expect(toggle).toBeVisible();
    expect(reads).toEqual([]);
    await toggle.focus();
    await page.keyboard.press("Enter");
    const panel = page.getByRole("region", { name: "創作步驟紀錄" });
    await expect(panel.locator("li")).toHaveCount(100);
    await expect(panel).toContainText("當時狀態未知");
    await expect(panel).toContainText("歷史紀錄有缺口");
    await expect(panel).toContainText("費用未確認");
    await expect(panel).toContainText("耗時未記錄");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await panel.getByRole("heading").scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath(`creation-trace-${width}.png`) });
    expect(
      (await new AxeBuilder({ page }).include('[aria-label="創作步驟紀錄"]').analyze()).violations,
    ).toEqual([]);
    await panel.getByRole("button", { name: "接續讀取步驟紀錄" }).click();
    await expect(panel.locator("li")).toHaveCount(1);
    await expect(panel.getByRole("heading")).toBeFocused();
    expect(reads.at(-1)).toBe(100);
    unreadable = true;
    await panel.getByRole("button", { name: "重新整理", exact: true }).click();
    await expect(panel.getByRole("alert")).toContainText("暫時無法讀取創作步驟紀錄");
    await expect(panel.locator("li")).toHaveCount(0);
    await expect(panel).not.toContainText("canary-secret");
    unreadable = false;
    await panel.getByRole("button", { name: "再試一次" }).click();
    await expect(panel.locator("li")).toHaveCount(1);
    expect(reads.at(-1)).toBe(100);
    expect(writes).toEqual([]);
  });
}

import { expect, test } from "@playwright/test";
import {
  ADMIN_AGENT_FINDINGS,
  ADMIN_AGENT_PROPOSAL,
  ADMIN_AGENT_PROPOSALS,
  ADMIN_AGENTS,
  AGENT_PROPOSAL,
  AGENT_REPORT_RUN,
} from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

for (const width of [375, 1280]) {
  test(`proposal processing units and separate limits stay readable at ${width}px`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await stubPlatform(page);
    await page.route(`**/admin/agents/proposals/${AGENT_PROPOSAL}`, (route) =>
      route.fulfill({
        json: {
          ...ADMIN_AGENT_PROPOSAL,
          action: "run-purge-accounts",
          reason: "過了寬限期的帳號待清理，建議補跑一次。",
          cites: ["/maintenance_jobs/purge-accounts/overdue_ratio"],
          preview: {
            counts: [
              {
                key: "accounts_past_grace",
                count: 3,
                at_most: true,
                unit: "account",
                batch_limit: 2,
              },
              { key: "expired_sessions", count: 5, at_most: false, unit: "session" },
            ],
          },
        },
      }),
    );
    await page.goto(`/admin/agents?proposal=${AGENT_PROPOSAL}`);
    const account = "過了寬限期的帳號：最多 3 個帳號（每次最多處理 2 個帳號；包含其關聯資料）";
    const sessions = "過期的登入：5 筆登入（沒有批次上限）";
    await expect(page.getByText(account, { exact: true })).toBeVisible();
    await expect(page.getByText(sessions, { exact: true })).toBeVisible();
    await page.screenshot({
      path: info.outputPath(`proposal-processing-${width}.png`),
      fullPage: true,
    });
    await page.locator("#admin-proposal-approve-note").fill("reviewed each limit");
    await page.getByRole("button", { name: "核准並執行", exact: true }).click();
    const scope = page.locator("#admin-proposal-approve-scope");
    await expect(scope).toContainText(account);
    await expect(scope).toContainText(sessions);
    await expect(page.getByRole("button", { name: "確認核准這個提案", exact: true })).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({
      path: info.outputPath(`proposal-processing-confirm-${width}.png`),
      fullPage: true,
    });
  });
}

for (const batchLimit of [undefined, 0, 25]) {
  test(`proposal confirmation includes its ${batchLimit ?? "absent"} batch limit and sends only the reviewed note`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 375, height: 900 });
    await stubPlatform(page);
    let approved = false;
    const writes: string[] = [];
    page.on("request", (request) => {
      if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) writes.push(request.url());
    });
    await page.route(`**/admin/agents/proposals/${AGENT_PROPOSAL}`, (route) =>
      route.fulfill({
        json: {
          ...ADMIN_AGENT_PROPOSAL,
          status: approved ? "approved" : "proposed",
          preview: { ...ADMIN_AGENT_PROPOSAL.preview, batch_limit: batchLimit },
          decided_at: approved ? "2026-10-08T03:00:00Z" : undefined,
          decision_note: approved ? "reviewed final scope" : undefined,
        },
      }),
    );
    await page.route(`**/admin/agents/proposals/${AGENT_PROPOSAL}/decision`, (route) => {
      expect(route.request().method()).toBe("PUT");
      expect(route.request().postDataJSON()).toEqual({
        decision: "approve",
        note: "reviewed final scope",
      });
      approved = true;
      return route.fulfill({ status: 204 });
    });
    await page.goto(`/admin/agents?proposal=${AGENT_PROPOSAL}`);
    await expect(page.getByRole("heading", { name: "提出時的預覽", exact: true })).toBeVisible();
    await expect(
      page.getByText("這是提出時的預覽；執行時會重新檢查，實際筆數可能不同。", { exact: true }),
    ).toBeVisible();
    const note = page.locator("#admin-proposal-approve-note");
    await note.fill("reviewed first scope");
    await page.getByRole("button", { name: "核准並執行", exact: true }).click();
    const scope = page.locator("#admin-proposal-approve-scope");
    await expect(scope).toContainText("立刻補跑「輪替分割表」");
    await expect(scope).toContainText("會刪除的 Trace 事件：1834 筆");
    await expect(scope).toContainText("這是提出時的預覽；執行時會重新檢查，實際筆數可能不同。");
    if (batchLimit === undefined) {
      await expect(scope).not.toContainText("預覽批次上限：");
    } else {
      await expect(scope).toContainText(`預覽批次上限：${batchLimit} 筆。`);
    }
    expect(writes).toEqual([]);
    await note.fill("  reviewed final scope  ");
    await expect(note).toBeFocused();
    await expect(scope).toHaveCount(0);
    await page.getByRole("button", { name: "核准並執行", exact: true }).click();
    const confirm = page.getByRole("button", { name: "確認核准這個提案", exact: true });
    await expect(confirm).toBeFocused();
    await page.screenshot({
      path: info.outputPath(`proposal-confirm-${batchLimit ?? "absent"}-phone.png`),
    });
    expect(writes).toEqual([]);
    await confirm.click();
    const result = page.locator("#admin-proposal-result");
    await expect(result).toContainText("立刻補跑「輪替分割表」：已核准。");
    await expect(result).toBeFocused();
    await expect(result).toBeInViewport({ ratio: 1 });
    expect(writes).toHaveLength(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({
      path: info.outputPath(`proposal-confirm-${batchLimit ?? "absent"}-result-phone.png`),
    });
  });
}

for (const malformed of ["risk", "identity", "preview"]) {
  test(`unreadable proposal ${malformed} keeps decisions closed until a complete retry`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 375, height: 900 });
    await stubPlatform(page);
    let recover = false;
    const writes: string[] = [];
    page.on("request", (request) => {
      if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) writes.push(request.url());
    });
    await page.route(`**/admin/agents/proposals/${AGENT_PROPOSAL}`, (route) =>
      route.fulfill({
        json: recover
          ? {
              ...ADMIN_AGENT_PROPOSAL,
              preview: { ...ADMIN_AGENT_PROPOSAL.preview, batch_limit: 0 },
            }
          : malformed === "risk"
            ? { ...ADMIN_AGENT_PROPOSAL, tier: "future-risk" }
            : malformed === "identity"
              ? { ...ADMIN_AGENT_PROPOSAL, id: "8e2f3a4b-5c6d-4e7f-8a9b-0c1d2e3f4a5b" }
              : {
                  ...ADMIN_AGENT_PROPOSAL,
                  preview: { counts: [{ key: "rows", count: 7, at_most: "false" }] },
                },
      }),
    );
    await page.goto(`/admin/agents?proposal=${AGENT_PROPOSAL}`);
    const detail = page.locator("section[aria-labelledby='admin-proposal-heading']");
    await expect(detail.getByRole("alert")).toContainText("暫時無法讀取這個提案");
    await expect(detail.getByRole("button", { name: "核准並執行", exact: true })).toHaveCount(0);
    await expect(
      detail.getByText("會刪除的 Trace 事件：1834 筆（處理單位與批次範圍未記錄）", { exact: true }),
    ).toHaveCount(0);
    recover = true;
    await detail.getByRole("button", { name: "再試一次", exact: true }).click();
    await expect(
      detail.getByText("預覽批次上限：0 筆。舊版快照未記錄套用範圍。", { exact: true }),
    ).toBeVisible();
    await page.locator("#admin-proposal-approve-note").fill("reviewed complete evidence");
    await detail.getByRole("button", { name: "核准並執行", exact: true }).click();
    const confirm = detail.getByRole("button", { name: "確認核准這個提案", exact: true });
    await expect(confirm).toBeFocused();
    await expect(page.locator("#admin-proposal-approve-scope")).toContainText(
      "會刪除的 Trace 事件：1834 筆",
    );
    expect(writes).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: info.outputPath(`proposal-${malformed}-recovered-phone.png`) });
  });
}

test("unreadable proposal queue refresh withdraws the decision count and retries without a write", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 375, height: 900 });
  await stubPlatform(page);
  let malformed = false;
  const writes: string[] = [];
  page.on("request", (request) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) writes.push(request.url());
  });
  await page.route(/\/admin\/agents\/proposals\?/, (route) =>
    route.fulfill({
      json: malformed
        ? {
            proposals: [{ ...ADMIN_AGENT_PROPOSALS.proposals[0], status: "future-status" }],
            total: 1,
          }
        : ADMIN_AGENT_PROPOSALS,
    }),
  );
  await page.goto("/admin/agents");
  const queue = page.locator("#admin-agent-proposals");
  await expect(page.getByRole("navigation", { name: "平台 Agent 工作區" })).toContainText(
    "待核准 1 件",
  );
  malformed = true;
  await queue.getByRole("button", { name: "重新整理", exact: true }).click();
  await expect(queue.getByRole("alert")).toContainText("暫時無法讀取提案");
  await expect(page.getByRole("navigation", { name: "平台 Agent 工作區" })).toContainText(
    "待核准 無法取得",
  );
  await expect(queue.getByRole("link", { name: "打開這個提案" })).toHaveCount(0);
  await expect(queue.getByText("待核准：0 件。", { exact: true })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("proposal-queue-unreadable-phone.png") });
  malformed = false;
  await queue.getByRole("button", { name: "再試一次", exact: true }).click();
  await expect(queue.getByRole("link", { name: "打開這個提案" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "平台 Agent 工作區" })).toContainText(
    "待核准 1 件",
  );
  expect(writes).toEqual([]);
});

test("unknown record labels keep proposal impact aligned with its confirmation", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 375, height: 900 });
  await stubPlatform(page);
  const writes: string[] = [];
  page.on("request", (request) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) writes.push(request.url());
  });
  await page.route(`**/admin/agents/proposals/${AGENT_PROPOSAL}`, (route) =>
    route.fulfill({
      json: {
        ...ADMIN_AGENT_PROPOSAL,
        action: "run-constructor",
        preview: { counts: [{ key: "__proto__", count: 7, at_most: true }] },
      },
    }),
  );
  await page.goto(`/admin/agents?proposal=${AGENT_PROPOSAL}`);
  const detail = page.locator("section[aria-labelledby='admin-proposal-heading']");
  await expect(detail.locator("strong").first()).toHaveText("立刻補跑「constructor」");
  await expect(
    detail.getByText("__proto__：最多 7 筆（處理單位與批次範圍未記錄）", { exact: true }),
  ).toBeVisible();
  await page.locator("#admin-proposal-approve-note").fill("reviewed impact");
  await page.getByRole("button", { name: "核准並執行", exact: true }).click();
  await expect(page.locator("#admin-proposal-approve-scope")).toContainText("__proto__：最多 7 筆");
  await expect(page.getByRole("button", { name: "確認核准這個提案" })).toBeFocused();
  expect(writes).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({
    path: info.outputPath("unknown-proposal-label-phone.png"),
    fullPage: false,
  });
});

test("restoring an Agent spend cap keeps keyboard focus on the result and updates the editor", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 375, height: 900 });
  await stubPlatform(page);
  let current = {
    ...ADMIN_AGENTS.agents[0],
    daily_spend_cap_usd_micros: 1_000_000,
    daily_spend_cap_overridden: true,
  };
  await page.route("**/admin/agents", (route) => route.fulfill({ json: { agents: [current] } }));
  await page.route("**/admin/agents/daily-report/spend-cap", async (route) => {
    expect(route.request().postDataJSON()).toEqual({
      daily_spend_cap_usd_micros: null,
      note: "back to normal",
    });
    current = { ...ADMIN_AGENTS.agents[0] };
    await route.fulfill({ json: current });
  });
  await page.goto("/admin/settings");
  await page.getByRole("link", { name: "平台 Agent", exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/agents#admin-agent-controls$/);
  const restore = page.getByText("恢復預設上限（$0.2000）", { exact: true });
  await restore.focus();
  await page.keyboard.press("Enter");
  await page.locator("#admin-agent-daily-report-cap-clear-note").fill("back to normal");
  await page.getByRole("button", { name: "把 daily-report 的上限改回預設 $0.2000" }).click();
  const result = page.locator("#admin-agent-daily-report-cap-result");
  await expect(result).toContainText("目前顯示預設 $0.2000");
  await expect(result).toBeFocused();
  await expect(result).toBeInViewport();
  await expect(restore).toHaveCount(0);
  await page.getByText("調整每日花費上限", { exact: true }).click();
  await expect(page.locator("#admin-agent-daily-report-cap")).toHaveValue("0.2");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath("admin-cap-result-phone.png"),
    fullPage: true,
  });
});

test("a focused Agent result stays visible when verification reveals additional metadata", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 900 });
  await stubPlatform(page);
  let wrote = false;
  let refreshing = false;
  let verify: (() => Promise<void>) | undefined;
  const before = {
    ...ADMIN_AGENTS.agents[0],
    daily_spend_cap_usd_micros: 1_000_000,
    daily_spend_cap_overridden: true,
  };
  await page.route("**/admin/agents", (route) => {
    if (route.request().isNavigationRequest()) return route.fallback();
    if (wrote && refreshing)
      return new Promise<void>((resolve) => {
        verify = async () => {
          await route.fulfill({
            json: {
              agents: [
                {
                  ...ADMIN_AGENTS.agents[0],
                  purpose: "這個 Agent 的用途與執行限制需要較長的說明。".repeat(40),
                },
              ],
            },
          });
          resolve();
        };
      });
    return route.fulfill({ json: { agents: [before] } });
  });
  await page.route("**/admin/agents/daily-report/spend-cap", (route) => {
    wrote = true;
    return route.fulfill({ json: ADMIN_AGENTS.agents[0] });
  });
  await page.goto("/admin/agents");
  await page.getByText("恢復預設上限（$0.2000）", { exact: true }).click();
  await page.locator("#admin-agent-daily-report-cap-clear-note").fill("back to normal");
  await page.getByRole("button", { name: "把 daily-report 的上限改回預設 $0.2000" }).click();
  const result = page.locator("#admin-agent-daily-report-cap-result");
  await expect(result).toContainText("最新上限尚未確認");
  refreshing = true;
  await page.getByRole("button", { name: "重新整理此 Agent 的上限" }).click();
  await expect.poll(() => Boolean(verify)).toBe(true);
  await result.focus();
  await verify!();
  await expect(result).toContainText("目前顯示預設 $0.2000");
  await expect(result).toBeFocused();
  await expect(result).toBeInViewport();
});

test("agent workbench moves focus between each detail and its queue on a narrow screen", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 900 });
  await stubPlatform(page);
  await page.goto("/admin/agents");

  const workbench = page.getByRole("navigation", { name: "平台 Agent 工作區" });
  await expect(workbench).toContainText("待核准 1 件");
  await expect(workbench).toContainText("待辦 2 件");
  const brake = page.locator("#admin-agent-brake");
  const proposals = page.locator("#admin-agent-proposals");
  await expect(brake.getByRole("button", { name: "拉下 Agent 煞車" })).toBeVisible();
  await expect(proposals).toContainText("提案清單上次取得於");
  expect((await brake.boundingBox())!.y).toBeLessThan((await proposals.boundingBox())!.y);
  await page.getByRole("link", { name: "打開這個提案" }).click();
  await expect(page.getByRole("heading", { name: "這個提案" })).toBeFocused();
  await expect(page.getByRole("heading", { name: "這個提案" })).toBeInViewport();
  await expect(workbench).toHaveCount(0);
  await expect(page.getByRole("button", { name: "核准並執行" })).toBeVisible();

  await page.getByRole("link", { name: "回到提案" }).click();
  await expect(workbench).toBeVisible();
  await expect(page.getByRole("heading", { name: "提案", exact: true })).toBeFocused();
  await page.getByRole("link", { name: "打開這件事" }).click();
  await expect(page.getByRole("heading", { name: "這件事" })).toBeFocused();
  await expect(workbench).toHaveCount(0);
  await page.getByRole("link", { name: "回到待辦" }).click();
  await expect(page.getByRole("heading", { name: "待辦", exact: true })).toBeFocused();
  await page.getByRole("link", { name: "看這次的步驟" }).first().click();
  await expect(page.getByRole("heading", { name: "這次執行", exact: true })).toBeFocused();
  await expect(page.getByRole("heading", { name: "這次執行", exact: true })).toBeInViewport();
  await page.getByRole("link", { name: "回到執行紀錄" }).click();
  await expect(page.getByRole("heading", { name: "日報與執行紀錄" })).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("an older finding stays reachable after loading more and returning from detail", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 900 });
  await stubPlatform(page);
  const later = {
    ...ADMIN_AGENT_FINDINGS.findings[0],
    id: "5c1d2e3f-4a5b-4c6d-8e7f-90a1b2c3d4e6",
    title: "較早的待辦",
  };
  await page.route(/\/admin\/agents\/findings(?:\?.*)?$/, (route) => {
    const cursor = new URL(route.request().url()).searchParams.get("cursor");
    return route.fulfill({
      json: cursor
        ? { findings: [later], counts: ADMIN_AGENT_FINDINGS.counts }
        : { ...ADMIN_AGENT_FINDINGS, next_cursor: "later" },
    });
  });
  await page.route(`**/admin/agents/findings/${later.id}`, (route) =>
    route.fulfill({ json: { finding: later, events: [] } }),
  );
  await page.goto("/admin/agents");

  const inbox = page.locator("#admin-agent-findings");
  await inbox.getByRole("button", { name: "載入更多待辦" }).click();
  await expect(inbox.getByText("較早的待辦")).toBeVisible();
  await inbox.getByRole("link", { name: "打開這件事" }).last().click();
  await expect(page.getByRole("heading", { name: "這件事" })).toBeVisible();
  await page.getByRole("link", { name: "回到待辦" }).click();
  await expect(inbox.getByText("較早的待辦")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("the proposal queue keeps its decision count and page across navigation and reload", async ({
  page,
}) => {
  await stubPlatform(page);
  const base = ADMIN_AGENT_PROPOSALS.proposals[0];
  await page.route(/\/admin\/agents\/proposals\?/, (route) => {
    const url = new URL(route.request().url());
    const view = url.searchParams.get("view");
    const offset = Number(url.searchParams.get("offset"));
    if (view === "closed") {
      return route.fulfill({ json: { proposals: [{ ...base, status: "expired" }], total: 1 } });
    }
    const proposals = Array.from({ length: 20 }, (_, index) => ({
      ...base,
      id:
        offset === 20 && index === 0
          ? base.id
          : `00000000-0000-4000-8000-${String(offset + index).padStart(12, "0")}`,
      reason: offset === 20 && index === 0 ? "第二頁仍有待核准提案。" : base.reason,
    }));
    return route.fulfill({ json: { proposals, total: 101 } });
  });
  await page.goto("/admin/agents");
  await expect(page.getByRole("navigation", { name: "平台 Agent 工作區" })).toContainText(
    "待核准 101 件",
  );
  const queue = page.locator("#admin-agent-proposals");
  await expect(queue.locator(".download-item")).toHaveCount(20);
  await queue.getByRole("button", { name: "下一頁" }).click();
  await expect(page).toHaveURL(/proposal_offset=20/);
  await expect(queue.getByText("第二頁仍有待核准提案。")).toBeVisible();
  await queue.getByText("第二頁仍有待核准提案。").locator("..").getByRole("link").click();
  await expect(page.getByRole("heading", { name: "這個提案" })).toBeVisible();
  await page.getByRole("link", { name: "回到提案" }).click();
  await expect(page).toHaveURL(/proposal_offset=20/);
  await expect(queue.getByText("第二頁仍有待核准提案。")).toBeVisible();
  await page.reload();
  await expect(queue.getByText("第二頁仍有待核准提案。")).toBeVisible();
  await queue.getByLabel("查看提案清單").selectOption("closed");
  await expect(page).toHaveURL(/proposal_view=closed/);
  await expect(queue).toContainText("最近七天結案：共 1 件");
});

test("a linked agent run shows its report before the collapsed raw steps", async ({ page }) => {
  await stubPlatform(page);
  await page.goto(`/admin/agents?run=${AGENT_REPORT_RUN}`);

  await expect(page.getByRole("heading", { name: "這次執行", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "需要注意：1 項" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "平台 Agent 工作區" })).toHaveCount(0);
  await expect(page.locator(".agent-step-raw")).toHaveCount(2);
  await expect(page.locator(".agent-step-raw[open]")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "回到執行紀錄" })).toBeVisible();
});

test("an older agent run link still shows its report outside the recent list", async ({ page }) => {
  await stubPlatform(page);
  await page.route("**/admin/agents/runs", (route) =>
    route.fulfill({ json: { runs: [], total: 73 } }),
  );
  await page.goto(`/admin/agents?run=${AGENT_REPORT_RUN}`);

  await expect(page.getByRole("heading", { name: "需要注意：1 項" })).toBeVisible();
  await expect(page.getByText("分割表輪替從來沒有成功過，已經超過兩個週期。")).toBeVisible();
});

test("the desktop workbench shows decisions and findings side by side without horizontal overflow", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await stubPlatform(page);
  await page.goto("/admin/agents");
  const proposals = page.locator("#admin-agent-proposals");
  const findings = page.locator("#admin-agent-findings");
  await expect(proposals.getByRole("link", { name: "打開這個提案" })).toBeVisible();
  await expect(findings.getByRole("link", { name: "打開這件事" })).toBeVisible();
  const proposalBox = (await proposals.boundingBox())!;
  const findingBox = (await findings.boundingBox())!;
  expect(findingBox.x).toBeGreaterThan(proposalBox.x);
  expect(Math.abs(findingBox.y - proposalBox.y)).toBeLessThan(24);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("destructive approval discloses scope before the final decision", async ({ page }) => {
  await stubPlatform(page);
  await page.goto("/admin/agents");
  await page.getByRole("link", { name: "打開這個提案" }).click();

  const ask = page.getByRole("button", { name: "核准並執行" });
  await expect(ask).toBeDisabled();
  await page.getByLabel("理由（必填，會寫進動作紀錄）").first().fill("run overdue maintenance");
  await ask.click();
  const confirm = page.getByRole("button", { name: "確認核准這個提案" });
  await expect(confirm).toBeFocused();
  await expect(confirm).toHaveAttribute("aria-describedby", "admin-proposal-approve-scope");
  await expect(page.locator("#admin-proposal-approve-scope")).toContainText(
    "會刪除的 Trace 事件：1834 筆",
  );
  await expect(page.locator("#admin-proposal-approve-scope")).toContainText("其他待審提案不受影響");
  await page.getByRole("button", { name: "取消" }).click();
  await expect(ask).toBeFocused();
  await expect(confirm).toHaveCount(0);
});

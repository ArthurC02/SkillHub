import { StrictMode, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { onlineManager, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { queryClient } from "../../../core/api/queryClient";
import { queryKeys } from "../../../core/api/queryKeys";
import { RunPreflight } from "./RunPreflight.page";
import {
  SKILL,
  RUN,
  TEST_CASE,
  VERSION,
  platformResponse,
} from "../../../testing/fixtures/platform";
import { pollUntil } from "../../../testing/poll";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  queryClient.clear();
  onlineManager.setOnline(true);
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container.remove();
  vi.unstubAllGlobals();
  onlineManager.setOnline(true);
});

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children }: { to: string; children?: unknown }) => (
    <a href={to}>{children as never}</a>
  ),
  useParams: () => ({ skillId: SKILL, runId: RUN, testCaseId: TEST_CASE }),
  useSearch: () => ({ skill: SKILL, version: VERSION, test_case: TEST_CASE }),
  useNavigate: () => () => Promise.resolve(),
}));

function platformWithPreflight(
  extra: Record<string, unknown>,
  fault?: { path: string; active: boolean },
) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const url = String(input).replace(/^https?:\/\/[^/]+/, "");
    const method = init?.method?.toUpperCase() ?? "GET";
    calls.push(`${method} ${url}`);
    if (fault?.active && method === "GET" && url === fault.path) {
      fault.active = false;
      return Promise.resolve(
        new Response(JSON.stringify({ error: "temporary read failure" }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    const { body, status } = platformResponse(url);
    const path = url.split("?")[0];
    const payload =
      path.endsWith("/runs/preflight") && body && typeof body === "object"
        ? { ...body, ...extra }
        : body;
    return Promise.resolve(
      new Response(JSON.stringify(payload), {
        status,
        headers: { "Content-Type": "application/json" },
      }),
    );
  });
  return calls;
}

async function renderPreflight() {
  await act(async () => {
    root = createRoot(container);
    root.render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <RunPreflight />
        </QueryClientProvider>
      </StrictMode>,
    );
  });
  await pollUntil(
    () =>
      queryClient.isFetching() === 0 && container.querySelector('[data-role="evidence"]') !== null,
    () => container.textContent,
    2000,
    { flushBeforeFirstCheck: true },
  );
  return container.textContent ?? "";
}

async function verifyPausedPreflightRead(key: readonly unknown[], path: string, wait: string) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const fault = { path, active: false };
  const calls = platformWithPreflight({}, fault);
  await renderPreflight();
  await pollUntil(
    () => queryClient.getQueryState(key)?.status === "success",
    () => `${queryClient.getQueryState(key)?.status}; ${container.textContent}`,
    2_000,
  );
  const readsBeforeError = calls.filter((call) => call === `GET ${path}`).length;
  expect(readsBeforeError).toBeGreaterThan(0);

  fault.active = true;
  await act(async () => queryClient.refetchQueries({ queryKey: key }));
  await pollUntil(
    () => queryClient.getQueryState(key)?.status === "error",
    () => `${queryClient.getQueryState(key)?.status}; ${container.textContent}`,
    2_000,
  );
  expect(queryClient.getQueryState(key)?.data).toBeDefined();
  const readsAfterError = calls.filter((call) => call === `GET ${path}`).length;

  await act(async () => onlineManager.setOnline(false));
  await act(async () => queryClient.refetchQueries({ queryKey: key }));
  await pollUntil(
    () =>
      queryClient.getQueryState(key)?.fetchStatus === "paused" &&
      container.textContent?.includes(wait) === true,
    () => `${JSON.stringify(queryClient.getQueryState(key))}; ${container.textContent}`,
    2_000,
  );
  expect(container.querySelector('[role="alert"]')).not.toBeNull();
  expect(queryClient.getQueryState(key)?.status).toBe("error");
  expect(queryClient.getQueryState(key)?.data).toBeDefined();
  expect(container.querySelector(".loading-skeleton")).toBeNull();
  expect(
    Array.from(container.querySelectorAll('[role="status"]')).filter(
      (status) => status.textContent === wait,
    ),
  ).toHaveLength(1);
  expect(calls.filter((call) => call === `GET ${path}`)).toHaveLength(readsAfterError);
  expect(calls.every((call) => call.startsWith("GET "))).toBe(true);

  await act(async () => onlineManager.setOnline(true));
  await pollUntil(
    () =>
      queryClient.getQueryState(key)?.status === "success" &&
      container.querySelector('[data-role="evidence"]') !== null &&
      !container.textContent?.includes(wait),
    () => `${queryClient.getQueryState(key)?.status}; ${container.textContent}`,
    2_000,
  );
  expect(calls.filter((call) => call === `GET ${path}`).length).toBeGreaterThan(readsAfterError);
  expect(calls.every((call) => call.startsWith("GET "))).toBe(true);
}

test("a cached test case error in the preflight shell waits while offline", async () => {
  await verifyPausedPreflightRead(
    queryKeys.testCases.detail(TEST_CASE),
    `/test-cases/${TEST_CASE}`,
    "等待連線以重新讀取測試題；恢復連線後會繼續讀取。",
  );
});

test("a cached skill error in the preflight shell waits while offline", async () => {
  await verifyPausedPreflightRead(
    queryKeys.skills.detail(SKILL),
    `/api/skills/${SKILL}`,
    "等待連線以重新讀取這個小工具；恢復連線後會繼續讀取。",
  );
});

test("a cached preflight error waits while offline", async () => {
  await verifyPausedPreflightRead(
    queryKeys.lab.preflight(SKILL, VERSION, TEST_CASE),
    `/skills/${SKILL}/runs/preflight?version_id=${VERSION}&test_case_id=${TEST_CASE}`,
    "等待連線以重新讀取權限摘要；恢復連線後會繼續讀取。",
  );
});

const startButton = () =>
  Array.from(container.querySelectorAll("button")).find((b) =>
    (b.textContent ?? "").includes("開始試跑"),
  );

test("a pair this deployment cannot run offers no button to start it", async () => {
  platformWithPreflight({ blocked: "content_not_curated" });
  const shown = await renderPreflight();

  expect(startButton(), "the refusal is known before the click, so the click must not exist").toBe(
    undefined,
  );
  expect(shown).toContain(
    "這個部署只跑目錄裡的小工具。這一版不在公開目錄、也不是被策展的那一版,所以按了也不會開始——要跑自己的小工具,請用有真正沙箱的部署。",
  );
});

test("an empty balance is named on the summary and tells the user who adds credits", async () => {
  platformWithPreflight({ blocked: "credit_balance" });
  const shown = await renderPreflight();

  expect(startButton(), "the run would be refused for credit, so there is nothing to click").toBe(
    undefined,
  );
  expect(shown).toContain(
    "點數不足,不能開始這次試跑。請聯絡管理者為這個帳號加點;加點後重新整理這一頁就能開始。",
  );
});

test("a balance short of the run's ceiling names the ceiling it was checked against", async () => {
  platformWithPreflight({ blocked: "credit_balance", ceiling_credits: 600 });
  const shown = await renderPreflight();

  expect(startButton()).toBe(undefined);
  expect(container.querySelector('[role="alert"].notice')?.textContent).toBe(
    "點數不夠這次試跑的上限 600 點，不能開始；實際只扣用掉的點數，但開始前餘額要夠付上限。請聯絡管理者為這個帳號加點；加點後重新整理這一頁就能開始。",
  );
  expect(shown).toContain("開始時會確認點數夠付這次試跑的上限 600 點；實際只扣用掉的點數。");
});

test.each([
  ["absent", undefined],
  ["zero", 0],
  ["negative", -1],
  ["fractional", 1.5],
  ["a string", "600"],
])("an unusable ceiling (%s) is not stated as a number", async (_, ceiling) => {
  platformWithPreflight({ blocked: "credit_balance", ceiling_credits: ceiling });
  const shown = await renderPreflight();

  expect(shown).not.toContain("的上限");
  expect(shown).toContain(
    "點數不足,不能開始這次試跑。請聯絡管理者為這個帳號加點;加點後重新整理這一頁就能開始。",
  );
});

test("a run the balance covers still says what the balance is checked against", async () => {
  platformWithPreflight({ ceiling_credits: 1 });
  const shown = await renderPreflight();

  expect(startButton()).toBeDefined();
  expect(shown).toContain("開始時會確認點數夠付這次試跑的上限 1 點；實際只扣用掉的點數。");
});

test("a platform budget that cannot cover the run names when it recovers and offers no button", async () => {
  platformWithPreflight({ blocked: "platform_model_budget" });
  const shown = await renderPreflight();

  expect(startButton(), "the run would be refused for the platform budget").toBe(undefined);
  expect(shown).toContain(
    "平台的模型總額度今天剩下的不夠這次試跑的上限,所以現在不能開始,也不會扣點。額度在台北時間每天上午 8 點恢復,之後重新整理這一頁就能開始。",
  );
});

for (const [blocked, says] of [
  ["workspace_concurrency", "這個工作區還有一次試跑沒有結束,一次只能跑一個"],
  ["quota_daily", "今天的試跑次數已經用完"],
  ["quota_window", "這段期間的試跑次數已經用完"],
  ["quota_unavailable", "現在算不出這個工作區還剩幾次試跑"],
] as const) {
  test(`a run the ${blocked} gate would refuse is named before confirming and offers no button`, async () => {
    platformWithPreflight({ blocked });
    const shown = await renderPreflight();

    expect(startButton(), `the run would be refused for ${blocked}`).toBe(undefined);
    expect(shown).toContain(says);
  });
}

test("a pair this deployment can run still offers the button", async () => {
  platformWithPreflight({});
  await renderPreflight();

  expect(startButton(), "nothing was blocked, so the run must still be startable").not.toBe(
    undefined,
  );
});

test("the safety gate separates run context from the permission evidence", async () => {
  platformWithPreflight({});
  await renderPreflight();

  const page = container.querySelector(".preflight-page");
  expect(page).not.toBeNull();
  expect(page!.querySelector(":scope > .preflight-context")).not.toBeNull();
  expect(page!.querySelector(":scope > .preflight-body [data-role='evidence']")).not.toBeNull();
});

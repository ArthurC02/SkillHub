import { expect, test } from "vitest";
import { ADMIN_DISPATCH, ADMIN_MAINTENANCE } from "../../testing/fixtures/platform";
import {
  type Reply,
  container,
  calls,
  stub,
  mountAt,
  waitFor,
  has,
  field,
  type,
  button,
  click,
} from "./testing/harness";

const LIST = "/admin/dispatch/maintenance";
const IDLE = ADMIN_MAINTENANCE.providers[0];
const BUSY = ADMIN_MAINTENANCE.providers[1];
const section = () =>
  field<HTMLElement>('section[aria-labelledby="admin-dispatch-maintenance"]').textContent ?? "";
const writes = () => calls.filter((call) => call.method !== "GET");

function serve(providers: unknown[], write: Reply = { status: 204, body: undefined }) {
  stub(true, (path, method) => {
    if (path === LIST) return { status: 200, body: { providers } };
    return method === "GET" ? undefined : write;
  });
}

for (const [name, blocker, counts, sentence] of [
  [
    "not in maintenance",
    "not_in_maintenance",
    {},
    "還沒有開始維護；要移除這個節點，先在下方開始維護，停止派新的 Run 給它。",
  ],
  [
    "incident held",
    "incident_held",
    {},
    "有 P1 事故煞車，清理暫停以保留現場；由人解除煞車後，清理才會繼續。",
  ],
  [
    "open attempts",
    "open_attempts",
    { open_attempts: 3 },
    "還有沒結束的執行嘗試（數量：3）；平台會繼續追蹤到結束，之後重新整理就不再列出。",
  ],
  [
    "open attempts, count absent",
    "open_attempts",
    { open_attempts: undefined },
    "還有沒結束的執行嘗試（數量：讀不到）；平台會繼續追蹤到結束，之後重新整理就不再列出。",
  ],
  [
    "uncleaned runs",
    "uncleaned_runs",
    { uncleaned_runs: 4 },
    "還有清理沒完成的 Run（數量：4）；平台會繼續清理，完成後重新整理就不再列出。",
  ],
  [
    "resources on the node",
    "resources_on_node",
    { resources_on_node: 5 },
    "節點回報仍有 Run 佔著資源，含已停止的容器（數量：5）；清理掉之前不要移除這台機器。",
  ],
  [
    "unreadable, two counts absent",
    "unreadable",
    { open_attempts: undefined, uncleaned_runs: 0, resources_on_node: undefined },
    "未結束的執行嘗試數、節點上佔著資源的 Run 數讀不到；平台不把讀不到當成 0，請重新整理，仍讀不到就先不要移除節點。",
  ],
  [
    "unreadable, one count absent",
    "unreadable",
    { uncleaned_runs: undefined },
    "清理未完成的 Run 數讀不到；平台不把讀不到當成 0，請重新整理，仍讀不到就先不要移除節點。",
  ],
  [
    "unreadable, every count present",
    "unreadable",
    {},
    "有些狀態讀不到；平台不把讀不到當成 0，請重新整理，仍讀不到就先不要移除節點。",
  ],
] as const) {
  test(`maintenance blocker ${name} is said in one sentence`, async () => {
    serve([{ ...BUSY, ...counts, blockers: [blocker] }]);
    await mountAt("/admin/dispatch");
    await waitFor(has("節點 node-2"));
    expect(
      Array.from(container.querySelectorAll(".download-item li"), (item) => item.textContent),
    ).toEqual([sentence]);
    expect(has("平台在這個節點上已經沒有任何東西")()).toBe(false);
  });
}

test("an incident hold makes cleanup wait for the release", async () => {
  serve([{ ...BUSY, blockers: ["incident_held", "uncleaned_runs"] }]);
  await mountAt("/admin/dispatch");
  await waitFor(has("事故煞車解除後會繼續清理"));
});

test("a retirable node is reported empty, with the machine still to be checked", async () => {
  serve([{ ...BUSY, retirable: true, blockers: [] }]);
  await mountAt("/admin/dispatch");
  await waitFor(has("平台在這個節點上已經沒有任何東西；移除前仍要自己核對要拆的機器就是這一台。"));
  expect(section()).toContain("其他節點照常接，這個節點上已經在跑的 Run 會照常跑完。");
  expect(container.querySelector(".download-item li")).toBeNull();
});

test("begin sends PUT with the note to the encoded provider name", async () => {
  serve([{ ...IDLE, provider: "rack a/1" }], { status: 200, body: BUSY });
  await mountAt("/admin/dispatch");
  await waitFor(has("節點 rack a/1"));
  await type("#admin-maintenance-target", "rack a/1");
  await type("#admin-maintenance-note", "  replace the disk  ");
  await click(button("開始維護"));
  await waitFor(has("開始節點 rack a/1 維護的請求已完成。"));
  expect(writes()).toEqual([
    {
      method: "PUT",
      url: "/admin/dispatch/maintenance/rack%20a%2F1",
      body: { note: "replace the disk" },
    },
  ]);
  await waitFor(() => calls.filter((call) => call.url === LIST).length > 1);
});

test("end sends DELETE only after the confirmation, also for an unconfigured node", async () => {
  serve([{ ...BUSY, configured: false }]);
  await mountAt("/admin/dispatch");
  await waitFor(has("已不在部署的節點清單"));
  await type("#admin-maintenance-target", "node-2");
  await type("#admin-maintenance-note", "disk replaced");
  await click(button("結束維護"));
  expect(writes()).toEqual([]);
  await click(button("確認結束維護"));
  await waitFor(has("結束節點 node-2 維護的請求已完成。"));
  expect(writes()).toEqual([
    {
      method: "DELETE",
      url: "/admin/dispatch/maintenance/node-2",
      body: { note: "disk replaced" },
    },
  ]);
});

test("a blank note cannot be sent", async () => {
  serve([IDLE]);
  await mountAt("/admin/dispatch");
  await waitFor(has("節點 node-1"));
  await type("#admin-maintenance-target", "node-1");
  await type("#admin-maintenance-note", "   ");
  expect(button("開始維護").disabled).toBe(true);
  await click(button("開始維護"));
  expect(writes()).toEqual([]);
});

test("a refusal is shown and clears on another node", async () => {
  serve([IDLE, { ...IDLE, provider: "node-3" }], {
    status: 400,
    body: { error: "節點不在設定裡" },
  });
  await mountAt("/admin/dispatch");
  await waitFor(has("節點 node-3"));
  await type("#admin-maintenance-target", "node-1");
  await type("#admin-maintenance-note", "replace the disk");
  await click(button("開始維護"));
  await waitFor(has("操作未被接受：節點不在設定裡"));
  await type("#admin-maintenance-target", "node-3");
  await waitFor(() => !has("操作未被接受")());
  expect(has("維護的請求已完成")()).toBe(false);
});

for (const [name, body] of [
  ["a missing list", {}],
  ["an unknown blocker", { providers: [{ ...BUSY, blockers: ["other"] }] }],
  ["retirable with blockers", { providers: [{ ...BUSY, retirable: true }] }],
  ["a text count", { providers: [{ ...BUSY, open_attempts: "0" }] }],
  ["a maintenance without a date", { providers: [{ ...BUSY, maintenance: { reason: "x" } }] }],
] as const) {
  test(`maintenance answer with ${name} is unreadable and recovers on refresh`, async () => {
    let current: unknown = body;
    stub(true, (path) => (path === LIST ? { status: 200, body: current } : undefined));
    await mountAt("/admin/dispatch");
    await waitFor(has("暫時無法讀取節點維護狀態"));
    expect(container.querySelector("#admin-maintenance-target")).toBeNull();
    expect(section()).not.toContain("node-2");
    current = ADMIN_MAINTENANCE;
    await click(button("重新整理派送狀態"));
    await waitFor(has("節點 node-2"));
    expect(has("暫時無法讀取節點維護狀態")()).toBe(false);
  });
}

test("a failed reread hides the nodes and keeps the unsent draft unsendable", async () => {
  let current: Reply = { status: 200, body: ADMIN_MAINTENANCE };
  stub(true, (path) => (path === LIST ? current : undefined));
  await mountAt("/admin/dispatch");
  await waitFor(has("節點 node-1"));
  await type("#admin-maintenance-target", "node-1");
  await type("#admin-maintenance-note", "replace the disk");
  current = { status: 503, body: { error: "service unavailable" } };
  await click(button("重新整理派送狀態"));
  await waitFor(has("暫時無法讀取節點維護狀態"));
  expect(container.querySelector(".download-item li")).toBeNull();
  expect(button("開始維護").disabled).toBe(true);
  expect(field<HTMLTextAreaElement>("#admin-maintenance-note").value).toBe("replace the disk");
});

test("a maintenance halt is named and is not offered to the resume action", async () => {
  const maintenance = { ...ADMIN_DISPATCH.halts[0], target: "node-2", source: "maintenance" };
  stub(true, (path) =>
    path === "/admin/dispatch"
      ? { status: 200, body: { dispatching: true, halts: [maintenance] } }
      : undefined,
  );
  await mountAt("/admin/dispatch");
  await waitFor(has("節點維護：只能在下方「節點維護」結束"));
  expect(container.querySelector("#admin-halt-lift-target")).toBeNull();
});

test("releasing an incident on a node under maintenance says it stays in maintenance", async () => {
  const incident = { ...ADMIN_DISPATCH.halts[0], target: "node-2" };
  const maintenance = { ...incident, source: "maintenance" };
  let halts = [incident, maintenance];
  stub(true, (path, method) => {
    if (path === "/admin/dispatch") return { status: 200, body: { dispatching: true, halts } };
    if (path !== "/admin/dispatch/halt" || method !== "DELETE") return undefined;
    halts = [maintenance];
    return { status: 204, body: undefined };
  });
  await mountAt("/admin/dispatch");
  await waitFor(() => container.querySelector("#admin-halt-lift-target") !== null);
  expect(field("#admin-halt-lift-target").querySelectorAll("option")).toHaveLength(2);
  await type("#admin-halt-lift-target", "node-2");
  await type("#admin-halt-lift-note", "incident resolved");
  await click(button("恢復派送"));
  expect(has("這個節點仍在維護中，解除後仍不接新的 Run。")()).toBe(true);
  await click(button("確認恢復派送"));
  await waitFor(has("這個節點的煞車已解除，但仍在維護中，不接新的 Run。"));
});

import { afterEach, expect, test, vi } from "vitest";
import {
  ADMIN_AGENTS,
  ADMIN_AGENT_PROPOSAL,
  ADMIN_AGENT_PROPOSALS,
  AGENT_PROPOSAL,
} from "../../../testing/fixtures/platform";
import {
  getPlatformAgents,
  getPlatformAgentProposal,
  getPlatformAgentProposals,
} from "../admin.service";

afterEach(() => vi.unstubAllGlobals());

const agent = ADMIN_AGENTS.agents[0];
const brake = { reason: "review", engaged_at: "2026-10-07T00:00:00Z" };
const actor = "11111111-2222-3333-4444-555555555555";
type Case = [string, unknown];
const valid: Case[] = [
  ["standard", ADMIN_AGENTS],
  ["empty list", { agents: [] }],
  ["disabled Agent", { agents: [{ ...agent, enabled: false }] }],
  ["brake", { agents: [agent], brake }],
  [
    "recorded actors",
    {
      agents: [{ ...agent, owner_user_id: actor }],
      brake: { ...brake, engaged_by_user_id: actor },
    },
  ],
];
for (const value of [-9007199254740991, 0, 9007199254740991]) {
  valid.push([
    `integer boundary ${value}`,
    {
      agents: [
        { ...agent, daily_spend_cap_usd_micros: value, default_daily_spend_cap_usd_micros: value },
      ],
    },
  ]);
}

test.each(valid)("complete %s Agent controls preserve their response", async (_name, body) => {
  const fetch = vi.fn((_input: RequestInfo | URL) =>
    Promise.resolve(new Response(JSON.stringify(body))),
  );
  vi.stubGlobal("fetch", fetch);
  await expect(getPlatformAgents()).resolves.toEqual(body);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0]?.[0]).toBe("/admin/agents");
});

const invalid: Case[] = [
  ...[null, [], true, {}].map((body): Case => [`body ${JSON.stringify(body)}`, body]),
  ...[null, {}, true, "agents"].map((agents): Case => [
    `list ${JSON.stringify(agents)}`,
    { agents },
  ]),
  ...[null, [], {}].map((entry): Case => [`entry ${JSON.stringify(entry)}`, { agents: [entry] }]),
];
for (const field of ["name", "purpose", "model_role"]) {
  for (const value of [undefined, null, 1])
    invalid.push([`${field} ${value}`, { agents: [{ ...agent, [field]: value }] }]);
}
for (const field of ["enabled", "daily_spend_cap_overridden"]) {
  for (const value of [undefined, null, "false", 0])
    invalid.push([`${field} ${value}`, { agents: [{ ...agent, [field]: value }] }]);
}
for (const field of ["daily_spend_cap_usd_micros", "default_daily_spend_cap_usd_micros"]) {
  for (const value of [undefined, null, "1", 0.5, -9007199254740992, 9007199254740992])
    invalid.push([`${field} ${value}`, { agents: [{ ...agent, [field]: value }] }]);
}
for (const field of ["tools", "actions"]) {
  for (const value of [undefined, null, {}, [null], [1]])
    invalid.push([`${field} ${JSON.stringify(value)}`, { agents: [{ ...agent, [field]: value }] }]);
}
for (const value of [null, 0, "invalid-id"]) {
  invalid.push([`owner ${value}`, { agents: [{ ...agent, owner_user_id: value }] }]);
  invalid.push([
    `brake actor ${value}`,
    { agents: [agent], brake: { ...brake, engaged_by_user_id: value } },
  ]);
}
for (const value of [
  null,
  [],
  {},
  { reason: "review" },
  { ...brake, reason: null },
  { ...brake, engaged_at: 0 },
  { ...brake, engaged_at: "not-a-time" },
]) {
  invalid.push([`brake ${JSON.stringify(value)}`, { agents: [agent], brake: value }]);
}

test.each(invalid)("Agent controls with %s stay unreadable", async (_name, body) => {
  vi.stubGlobal("fetch", () => Promise.resolve(new Response(JSON.stringify(body))));
  await expect(getPlatformAgents()).rejects.toThrow("Invalid Agent controls response");
});

const proposal = ADMIN_AGENT_PROPOSALS.proposals[0];

test.each([
  ["proposed", "destructive", "proposed"],
  ["approved", "read_only", "processing"],
  ["running", "reversible", "processing"],
  ["rejected", "destructive", "closed"],
  ["expired", "destructive", "closed"],
  ["succeeded", "destructive", "closed"],
  ["failed", "destructive", "closed"],
] as const)(
  "proposal reader preserves the %s state and its %s tier",
  async (status, tier, view) => {
    const body = { proposals: [{ ...proposal, status, tier }], total: 1 };
    const fetch = vi.fn(() => Promise.resolve(new Response(JSON.stringify(body))));
    vi.stubGlobal("fetch", fetch);
    await expect(getPlatformAgentProposals(view, 0)).resolves.toEqual(body);
    expect(fetch).toHaveBeenCalledWith(
      `/admin/agents/proposals?view=${view}&offset=0`,
      expect.anything(),
    );
  },
);

test("proposal reader preserves an empty later page without guessing its count", async () => {
  const body = { proposals: [], total: 0, revision: "next" };
  vi.stubGlobal("fetch", () => Promise.resolve(new Response(JSON.stringify(body))));
  await expect(getPlatformAgentProposals("closed", 20)).resolves.toEqual(body);
});

const invalidProposals: Case[] = [
  ["null row", null],
  ["array row", []],
  ["missing identity", { ...proposal, id: undefined }],
  ["invalid identity", { ...proposal, id: "not-a-uuid" }],
  ...["agent", "action", "reason"].flatMap((field): Case[] => [
    [`missing ${field}`, { ...proposal, [field]: undefined }],
    [`numeric ${field}`, { ...proposal, [field]: 1 }],
  ]),
  ...["tier", "status"].flatMap((field): Case[] => [
    [`missing ${field}`, { ...proposal, [field]: undefined }],
    [`unknown ${field}`, { ...proposal, [field]: "future-value" }],
  ]),
  ...["proposed_at", "expires_at"].flatMap((field): Case[] => [
    [`missing ${field}`, { ...proposal, [field]: undefined }],
    [`invalid ${field}`, { ...proposal, [field]: "not-a-date" }],
  ]),
  ["null finished time", { ...proposal, finished_at: null }],
  ["invalid finished time", { ...proposal, finished_at: "not-a-date" }],
];

test.each(invalidProposals)(
  "proposal reader refuses a %s without keeping a partial page",
  async (_name, row) => {
    vi.stubGlobal("fetch", () =>
      Promise.resolve(new Response(JSON.stringify({ proposals: [proposal, row], total: 2 }))),
    );
    await expect(getPlatformAgentProposals("proposed", 0)).rejects.toThrow(
      "Invalid proposal queue response",
    );
  },
);

test.each([null, [], {}, { proposals: {} }])(
  "proposal reader refuses the incomplete envelope %j",
  async (body) => {
    vi.stubGlobal("fetch", () => Promise.resolve(new Response(JSON.stringify(body))));
    await expect(getPlatformAgentProposals("proposed", 0)).rejects.toThrow(
      "Invalid proposal queue response",
    );
  },
);

test.each([
  ["required fields", ADMIN_AGENT_PROPOSAL],
  [
    "optional fields",
    {
      ...ADMIN_AGENT_PROPOSAL,
      status: "succeeded",
      finished_at: "2026-10-08T03:00:00Z",
      decided_by_user_id: actor,
      decided_at: "2026-10-08T02:01:00Z",
      started_at: "2026-10-08T02:02:00Z",
      decision_note: "reviewed",
      outcome: "completed",
      preview: { ...ADMIN_AGENT_PROPOSAL.preview, batch_limit: 25 },
    },
  ],
  [
    "open names and extra fields",
    {
      ...ADMIN_AGENT_PROPOSAL,
      agent: "future-agent",
      action: "run-future-job",
      preview: {
        counts: [
          { key: "future-count", count: 7, at_most: true },
          { key: "__proto__", count: 0, at_most: false },
        ],
        details: "kept",
      },
      details: { revision: "next" },
    },
  ],
  [
    "uppercase identities",
    {
      ...ADMIN_AGENT_PROPOSAL,
      id: AGENT_PROPOSAL.toUpperCase(),
      run_id: ADMIN_AGENT_PROPOSAL.run_id.toUpperCase(),
    },
  ],
  [
    "zero batch limit",
    { ...ADMIN_AGENT_PROPOSAL, preview: { ...ADMIN_AGENT_PROPOSAL.preview, batch_limit: 0 } },
  ],
  [
    "safe count boundary",
    {
      ...ADMIN_AGENT_PROPOSAL,
      preview: { counts: [{ key: "rows", count: Number.MAX_SAFE_INTEGER, at_most: true }] },
    },
  ],
  ...[undefined, 1, 2147483647].map((batch_limit): Case => [
    `per-count limit ${batch_limit}`,
    {
      ...ADMIN_AGENT_PROPOSAL,
      preview: {
        counts: [
          { key: "accounts_past_grace", count: 3, at_most: true, unit: "account", batch_limit },
        ],
      },
    },
  ]),
] as Case[])("proposal detail reader preserves %s", async (_name, body) => {
  const fetch = vi.fn(() => Promise.resolve(new Response(JSON.stringify(body))));
  vi.stubGlobal("fetch", fetch);
  await expect(getPlatformAgentProposal(AGENT_PROPOSAL)).resolves.toEqual(body);
  expect(fetch).toHaveBeenCalledWith(
    `/admin/agents/proposals/${AGENT_PROPOSAL}`,
    expect.anything(),
  );
});

const invalidDetails: Case[] = [
  ["null response", null],
  ["array response", []],
  ["unknown risk", { ...ADMIN_AGENT_PROPOSAL, tier: "future-risk" }],
  ["different identity", { ...ADMIN_AGENT_PROPOSAL, id: actor }],
  ["missing run", { ...ADMIN_AGENT_PROPOSAL, run_id: undefined }],
  ["invalid run", { ...ADMIN_AGENT_PROPOSAL, run_id: "invalid" }],
  ...[undefined, null, {}, [1]].map((cites): Case => [
    `cites ${JSON.stringify(cites)}`,
    { ...ADMIN_AGENT_PROPOSAL, cites },
  ]),
  ...[undefined, null, []].map((preview): Case => [
    `preview ${JSON.stringify(preview)}`,
    { ...ADMIN_AGENT_PROPOSAL, preview },
  ]),
  ["non-array counts", { ...ADMIN_AGENT_PROPOSAL, preview: { counts: {} } }],
  ...[
    null,
    [],
    { key: 1, count: 7, at_most: false },
    { key: "rows", count: "7", at_most: false },
    { key: "rows", at_most: false },
    { key: "rows", count: 0.5, at_most: false },
    { key: "rows", count: Number.MAX_SAFE_INTEGER + 1, at_most: false },
    { key: "rows", count: 7 },
    { key: "rows", count: 7, at_most: "false" },
    ...[null, "", " ", 1].map((unit) => ({ key: "rows", count: 7, at_most: true, unit })),
    ...[null, 0, -1, 1.5, 2147483648].map((batch_limit) => ({
      key: "rows",
      count: 7,
      at_most: true,
      unit: "account",
      batch_limit,
    })),
    { key: "rows", count: 7, at_most: true, batch_limit: 2 },
  ].map((item): Case => [
    `count ${JSON.stringify(item)}`,
    { ...ADMIN_AGENT_PROPOSAL, preview: { counts: [item] } },
  ]),
  ...[null, 0.5, Number.MAX_SAFE_INTEGER + 1].map((batch_limit): Case => [
    `limit ${batch_limit}`,
    { ...ADMIN_AGENT_PROPOSAL, preview: { ...ADMIN_AGENT_PROPOSAL.preview, batch_limit } },
  ]),
  ["invalid actor", { ...ADMIN_AGENT_PROPOSAL, decided_by_user_id: "unknown" }],
  ["invalid decision time", { ...ADMIN_AGENT_PROPOSAL, decided_at: "not-a-date" }],
  ["numeric start time", { ...ADMIN_AGENT_PROPOSAL, started_at: 1 }],
  ["numeric decision note", { ...ADMIN_AGENT_PROPOSAL, decision_note: 1 }],
  ["object outcome", { ...ADMIN_AGENT_PROPOSAL, outcome: {} }],
];

test.each(invalidDetails)("proposal detail reader refuses %s", async (_name, body) => {
  vi.stubGlobal("fetch", () => Promise.resolve(new Response(JSON.stringify(body))));
  await expect(getPlatformAgentProposal(AGENT_PROPOSAL)).rejects.toThrow(
    "Invalid proposal detail response",
  );
});

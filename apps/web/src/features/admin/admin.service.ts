import { SetPlatformAgentSpendCapBodyDailySpendCapUsdMicrosMaximum } from "@skillhub/api-client-ts/limits";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, apiFetch, isLastingReadFailure } from "../../core/api/client";
import { useMe } from "../../core/session/me.service";
import { queryKeys } from "../../core/api/queryKeys";

export const AGENT_RUN_POLL_MS = 3000;

export type AccountLookup = {
  user_id: string;
  email: string;
  display_name: string;
  workspace_id: string;
  created_at: string;
  deletion_requested_at: string | null;
  in_beta_allowlist: boolean;
};

export type CreditLedgerEntry = {
  kind: "debit" | "grant" | "topup" | "adjustment";
  delta_credits: number;
  ref_type: string | null;
  estimated: boolean;
  created_at: string;
};

export type CreditLedger = {
  workspace_id: string;
  balance_credits: number;
  entries: CreditLedgerEntry[];
};

export type SkillGovernance = {
  skill_id: string;
  workspace_id: string;
  name: string;
  access_restriction: string | null;
  redistribution: string;
  takedown_at: string | null;
  takedown_reason: string | null;
  deleted_at: string | null;
};

export type DispatchHalt = {
  target: string;
  source: "p1_incident" | "orphan_threshold";
  reason: string;
  declared_at: string;
  clear_rounds?: number;
  automatic_recovery: boolean;
};

export type DispatchStatus = { dispatching: boolean; halts: DispatchHalt[] };

export type ModelCallBudget = {
  kind: string;
  seconds: number | null;
  default_seconds: number;
  min_seconds: number;
  max_seconds: number;
  reason: string | null;
  set_at: string | null;
};

export type Rosters = { operator_user_ids: string[]; beta_allowlist: string[] };

export type OperatorAuditEvent = {
  actor_kind: "person" | "agent" | "system";
  actor_user_id: string | null;
  actor_agent_id: string | null;
  action: string;
  resource_type: string;
  resource_id: string | null;
  workspace_id: string | null;
  occurred_at: string;
  metadata: Record<string, unknown>;
};

export type ExposureRelease = {
  release_id: string;
  version_id: string;
  version_number: number;
  content_hash: string;
  released_at: string;
};

export type ExposureQueueEntry = {
  publisher: string;
  name: string;
  address: string;
  release: ExposureRelease;
  sequence: number;
  reviewed_again: boolean;
};

export type EnrichmentFinding = {
  rule: "runtime_not_in_limitations" | "unsupported_appraisal" | "non_english_in_en_example";
  field: string;
  token?: string;
};

export type ExposureSnapshot = {
  version_id: string;
  current: boolean;
  name: string;
  summary: string;
  enriched_summary: string;
  task_examples: string;
  tags: unknown;
  limitations: string;
  enriched: boolean;
  digest: string;
  enrichment_findings: EnrichmentFinding[] | null;
};

export type ExposureDecision = "approved" | "revoked";

export type ExposureReviewRecord = {
  sequence: number;
  release_id: string;
  content_hash: string;
  snapshot_digest: string;
  decision: ExposureDecision;
  reason: string;
  reviewer_user_id: string;
  reviewed_at: string;
};

export type ExposureCase = {
  publisher: string;
  name: string;
  address: string;
  status: "published" | "delisted";
  release: ExposureRelease;
  sequence: number;
  exposed: boolean;
  approval: {
    allowed: boolean;
    refusal?: { error: string; reason: string };
  };
  snapshot?: ExposureSnapshot;
  history: ExposureReviewRecord[];
};

export type CostStatisticsWindow = {
  kind: string;
  window_start: string;
  window_end: string;
  sample_count: number;
  p50_usd_micros: number | null;
  p90_usd_micros: number | null;
  p95_usd_micros: number | null;
  max_usd_micros: number | null;
};

function useOperator(): boolean {
  return useMe().data?.operator === true;
}

function send(method: string, body: unknown): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

export async function lookupAccount(email: string): Promise<AccountLookup> {
  const result = await apiFetch<unknown>(`/admin/accounts?email=${encodeURIComponent(email)}`);
  if (!isAccountLookup(result)) throw new Error("Invalid account lookup response");
  return result;
}

function isAccountLookup(value: unknown): value is AccountLookup {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const account = value as Partial<AccountLookup>;
  return (
    [account.user_id, account.workspace_id].every(
      (id) =>
        typeof id === "string" &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id),
    ) &&
    typeof account.email === "string" &&
    typeof account.display_name === "string" &&
    typeof account.in_beta_allowlist === "boolean" &&
    typeof account.created_at === "string" &&
    Number.isFinite(Date.parse(account.created_at)) &&
    (account.deletion_requested_at === null ||
      (typeof account.deletion_requested_at === "string" &&
        Number.isFinite(Date.parse(account.deletion_requested_at))))
  );
}

export function useAccountLookup(email: string) {
  return useQuery({
    queryKey: queryKeys.admin.account(email),
    queryFn: () => lookupAccount(email),
    enabled: useOperator() && email !== "",
  });
}

export async function getCreditLedger(workspaceId: string): Promise<CreditLedger> {
  const result = await apiFetch<unknown>(`/admin/credits/${encodeURIComponent(workspaceId)}`);
  if (!isCreditLedger(result, workspaceId)) throw new Error("Invalid credit ledger response");
  return result;
}

function isCreditLedger(value: unknown, workspaceId: string): value is CreditLedger {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const ledger = value as Partial<CreditLedger>;
  return (
    typeof ledger.workspace_id === "string" &&
    ledger.workspace_id.toLowerCase() === workspaceId.toLowerCase() &&
    Number.isSafeInteger(ledger.balance_credits) &&
    Array.isArray(ledger.entries) &&
    ledger.entries.every(isCreditLedgerEntry)
  );
}

function isCreditLedgerEntry(value: unknown): value is CreditLedgerEntry {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const entry = value as Partial<CreditLedgerEntry>;
  return (
    ["debit", "grant", "topup", "adjustment"].includes(entry.kind ?? "") &&
    Number.isSafeInteger(entry.delta_credits) &&
    (entry.ref_type === null || typeof entry.ref_type === "string") &&
    typeof entry.estimated === "boolean" &&
    typeof entry.created_at === "string" &&
    Number.isFinite(Date.parse(entry.created_at))
  );
}

export function useCreditLedger(workspaceId: string) {
  return useQuery({
    queryKey: queryKeys.admin.ledger(workspaceId),
    queryFn: () => getCreditLedger(workspaceId),
    enabled: useOperator(),
  });
}

type CreditGrantResult = {
  workspace_id: string;
  balance_credits: number;
  amount_credits: number;
};

export async function grantCredits(
  workspaceId: string,
  body: { amount_credits: number; reason: string; idempotency_key: string },
): Promise<CreditGrantResult> {
  const result = await apiFetch<unknown>(
    `/admin/credits/${encodeURIComponent(workspaceId)}/grants`,
    send("POST", body),
  );
  if (!isCreditGrantResult(result, workspaceId, body.amount_credits))
    throw new Error("Invalid credit grant response");
  return result;
}

function isCreditGrantResult(
  value: unknown,
  workspaceId: string,
  amount: number,
): value is CreditGrantResult {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const result = value as Partial<CreditGrantResult>;
  return (
    typeof result.workspace_id === "string" &&
    result.workspace_id.toLowerCase() === workspaceId.toLowerCase() &&
    Number.isSafeInteger(result.balance_credits) &&
    Number.isSafeInteger(result.amount_credits) &&
    result.amount_credits === amount
  );
}

export function useGrantCredits(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { amount_credits: number; reason: string; idempotency_key: string }) =>
      grantCredits(workspaceId, body),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: queryKeys.admin.ledger(workspaceId) }),
  });
}

export async function getGovernance(q: string): Promise<{ skills: SkillGovernance[] }> {
  const result = await apiFetch<unknown>(`/admin/skills?q=${encodeURIComponent(q)}`);
  if (!result || typeof result !== "object" || Array.isArray(result))
    throw new Error("Invalid governance response");
  const response = result as { skills?: unknown };
  if (!Array.isArray(response.skills) || !response.skills.every(isSkillGovernance))
    throw new Error("Invalid governance response");
  return result as { skills: SkillGovernance[] };
}

function isSkillGovernance(value: unknown): value is SkillGovernance {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const skill = value as Partial<SkillGovernance>;
  return (
    [skill.skill_id, skill.workspace_id].every(
      (id) =>
        typeof id === "string" &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id),
    ) &&
    typeof skill.name === "string" &&
    typeof skill.redistribution === "string" &&
    [skill.access_restriction, skill.takedown_reason].every(
      (text) => text === null || typeof text === "string",
    ) &&
    [skill.takedown_at, skill.deleted_at].every(
      (at) => at === null || (typeof at === "string" && Number.isFinite(Date.parse(at))),
    )
  );
}

export function useGovernance(q: string) {
  return useQuery({
    queryKey: queryKeys.admin.skillSearch(q),
    queryFn: () => getGovernance(q),
    enabled: useOperator() && q !== "",
  });
}

export function useGovernanceAction(
  skillId: string,
  action: "restriction" | "redistribution" | "takedown",
  onComplete?: (submitted: { method: "PUT" | "DELETE"; body: Record<string, unknown> }) => void,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ method, body }: { method: "PUT" | "DELETE"; body: Record<string, unknown> }) =>
      apiFetch<unknown>(`/admin/skills/${skillId}/${action}`, send(method, body)),
    onSuccess: (_result, submitted) => {
      onComplete?.(submitted);
      return queryClient.invalidateQueries({ queryKey: queryKeys.admin.skills });
    },
  });
}

export async function getDispatchStatus(): Promise<DispatchStatus> {
  const result = await apiFetch<unknown>("/admin/dispatch");
  if (!isDispatchStatus(result)) throw new Error("Invalid dispatch status response");
  return result;
}

function isDispatchStatus(value: unknown): value is DispatchStatus {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const status = value as Partial<DispatchStatus>;
  return (
    typeof status.dispatching === "boolean" &&
    Array.isArray(status.halts) &&
    status.halts.every(isDispatchHalt)
  );
}

function isDispatchHalt(value: unknown): value is DispatchHalt {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const halt = value as Partial<DispatchHalt>;
  return (
    typeof halt.target === "string" &&
    (halt.source === "p1_incident" || halt.source === "orphan_threshold") &&
    typeof halt.reason === "string" &&
    typeof halt.declared_at === "string" &&
    Number.isFinite(Date.parse(halt.declared_at)) &&
    typeof halt.automatic_recovery === "boolean" &&
    (halt.clear_rounds === undefined || Number.isSafeInteger(halt.clear_rounds))
  );
}

export function useDispatchStatus() {
  return useQuery({
    queryKey: queryKeys.admin.dispatch,
    queryFn: getDispatchStatus,
    enabled: useOperator(),
  });
}

export function useDispatchHalt(method: "PUT" | "DELETE") {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { note: string; provider?: string }) =>
      apiFetch<{ note?: string } | undefined>("/admin/dispatch/halt", send(method, body)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.admin.dispatch }),
  });
}

export async function getModelBudgets(): Promise<{ budgets: ModelCallBudget[] }> {
  const result = await apiFetch<unknown>("/admin/model-budgets");
  if (!result || typeof result !== "object" || Array.isArray(result))
    throw new Error("Invalid model budgets response");
  const response = result as { budgets?: unknown };
  if (!Array.isArray(response.budgets) || !response.budgets.every(isModelCallBudget))
    throw new Error("Invalid model budgets response");
  return result as { budgets: ModelCallBudget[] };
}

function isModelCallBudget(value: unknown): value is ModelCallBudget {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const budget = value as Partial<ModelCallBudget>;
  return (
    typeof budget.kind === "string" &&
    [budget.default_seconds, budget.min_seconds, budget.max_seconds].every(Number.isSafeInteger) &&
    (budget.seconds === null || Number.isSafeInteger(budget.seconds)) &&
    (budget.reason === null || typeof budget.reason === "string") &&
    (budget.set_at === null ||
      (typeof budget.set_at === "string" && Number.isFinite(Date.parse(budget.set_at))))
  );
}

export function useModelBudgets() {
  return useQuery({
    queryKey: queryKeys.admin.modelBudgets,
    queryFn: getModelBudgets,
    enabled: useOperator(),
  });
}

export function useModelBudgetChange(method: "PUT" | "DELETE") {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ kind, ...body }: { kind: string; reason: string; seconds?: number }) =>
      apiFetch<unknown>(`/admin/model-budgets/${encodeURIComponent(kind)}`, send(method, body)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.admin.modelBudgets }),
  });
}

export async function getRosters(): Promise<Rosters> {
  const result = await apiFetch<unknown>("/admin/rosters");
  if (!isRosters(result)) throw new Error("Invalid rosters response");
  return result;
}

function isRosters(value: unknown): value is Rosters {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const result = value as Partial<Rosters>;
  return (
    Array.isArray(result.operator_user_ids) &&
    result.operator_user_ids.every(
      (id) =>
        typeof id === "string" &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id),
    ) &&
    Array.isArray(result.beta_allowlist) &&
    result.beta_allowlist.every((id) => typeof id === "string")
  );
}

export function useRosters() {
  return useQuery({
    queryKey: queryKeys.admin.rosters,
    queryFn: getRosters,
    enabled: useOperator(),
  });
}

const AUDIT_PAGE = 50;

type OperatorAuditPage = { events: OperatorAuditEvent[]; next_cursor?: string };

export async function getOperatorAuditLog(cursor: string): Promise<OperatorAuditPage> {
  const result = await apiFetch<unknown>(
    `/admin/audit-log?limit=${AUDIT_PAGE}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
  );
  if (!isOperatorAuditPage(result)) throw new Error("Invalid audit log response");
  return result;
}

function isOperatorAuditPage(value: unknown): value is OperatorAuditPage {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const page = value as Partial<OperatorAuditPage>;
  return (
    Array.isArray(page.events) &&
    page.events.every(isOperatorAuditEvent) &&
    (page.next_cursor === undefined ||
      (typeof page.next_cursor === "string" && page.next_cursor.length > 0))
  );
}

function isOperatorAuditEvent(value: unknown): value is OperatorAuditEvent {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const event = value as Partial<OperatorAuditEvent>;
  return (
    ["person", "agent", "system"].includes(event.actor_kind ?? "") &&
    [event.actor_user_id, event.actor_agent_id, event.resource_id, event.workspace_id].every(
      (id) =>
        id === null ||
        (typeof id === "string" &&
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)),
    ) &&
    typeof event.action === "string" &&
    typeof event.resource_type === "string" &&
    typeof event.occurred_at === "string" &&
    Number.isFinite(Date.parse(event.occurred_at)) &&
    event.metadata !== null &&
    typeof event.metadata === "object" &&
    !Array.isArray(event.metadata)
  );
}

export function useOperatorAuditLog() {
  return useInfiniteQuery({
    queryKey: queryKeys.admin.auditLog,
    initialPageParam: "",
    queryFn: ({ pageParam }) => getOperatorAuditLog(pageParam),
    getNextPageParam: (last) => last.next_cursor,
    enabled: useOperator(),
  });
}

export function useExposureQueue() {
  return useQuery({
    queryKey: queryKeys.admin.exposureQueue,
    queryFn: () => apiFetch<{ publications: ExposureQueueEntry[] }>("/admin/exposure-reviews"),
    enabled: useOperator(),
  });
}

export function useExposureCase(publication: string) {
  return useQuery({
    queryKey: queryKeys.admin.exposureCase(publication),
    queryFn: () => apiFetch<ExposureCase>(`/admin/publications/${publication}/exposure`),
    enabled: useOperator() && publication !== "",
  });
}

export function useReviewExposure(publication: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      release_id: string;
      expected_sequence: number;
      expected_snapshot_digest: string;
      decision: ExposureDecision;
      reason: string;
    }) => apiFetch<ExposureCase>(`/admin/publications/${publication}/exposure`, send("POST", body)),
    onSuccess: (currentCase) => {
      queryClient.setQueryData(queryKeys.admin.exposureCase(publication), currentCase);
      queryClient.invalidateQueries({ queryKey: queryKeys.admin.exposureQueue });
      queryClient.invalidateQueries({ queryKey: queryKeys.admin.exposureCase(publication) });
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.admin.exposureCase(publication) });
      }
    },
  });
}

export async function getCostStatistics(): Promise<{ statistics: CostStatisticsWindow[] }> {
  const result = await apiFetch<unknown>("/admin/cost-statistics");
  if (!isCostStatistics(result)) throw new Error("Invalid cost response");
  return result;
}

function isCostStatistics(value: unknown): value is { statistics: CostStatisticsWindow[] } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const statistics = (value as { statistics?: unknown }).statistics;
  return Array.isArray(statistics) && statistics.every(isCostStatisticsWindow);
}

function isCostStatisticsWindow(value: unknown): value is CostStatisticsWindow {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const statistic = value as Partial<CostStatisticsWindow>;
  return (
    typeof statistic.kind === "string" &&
    [statistic.window_start, statistic.window_end].every(
      (date) => typeof date === "string" && Number.isFinite(Date.parse(date)),
    ) &&
    Number.isSafeInteger(statistic.sample_count) &&
    [
      statistic.p50_usd_micros,
      statistic.p90_usd_micros,
      statistic.p95_usd_micros,
      statistic.max_usd_micros,
    ].every((amount) => amount === null || Number.isSafeInteger(amount))
  );
}

export function useCostStatistics() {
  return useQuery({
    queryKey: queryKeys.admin.costStatistics,
    queryFn: getCostStatistics,
    enabled: useOperator(),
  });
}

const usdFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 4,
  maximumFractionDigits: 6,
});

export function usd(micros: number | null): string {
  return micros === null ? "未測量" : usdFormatter.format(micros / 1_000_000);
}

export type PlatformAgent = {
  name: string;
  purpose: string;
  model_role: string;
  daily_spend_cap_usd_micros: number;
  default_daily_spend_cap_usd_micros: number;
  daily_spend_cap_overridden: boolean;
  tools: string[];
  actions: string[];
  enabled: boolean;
  owner_user_id?: string;
};

export type PlatformAgentBrake = {
  reason: string;
  engaged_at: string;
  engaged_by_user_id?: string;
};

export type PlatformAgentRunStatus = "running" | "completed" | "incomplete" | "stopped" | "failed";

export type PlatformAgentRun = {
  id: string;
  agent: string;
  status: PlatformAgentRunStatus;
  reason?: string;
  started_at: string;
  finished_at?: string;
  last_step_at?: string;
  result?: Record<string, unknown>;
  steps: number;
  usd_micros: number;
  unpriced_steps: number;
};

export type PlatformAgentStep = {
  seq: number;
  tool: string;
  arguments: string;
  result: string;
  model: string;
  prompt_tokens: number;
  completion_tokens: number;
  usd_micros?: number;
  created_at: string;
};

function isAgentActor(value: unknown) {
  return (
    value === undefined ||
    (typeof value === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value))
  );
}

function isPlatformAgent(value: unknown): value is PlatformAgent {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const agent = value as Partial<PlatformAgent>;
  return (
    [agent.name, agent.purpose, agent.model_role].every((field) => typeof field === "string") &&
    Number.isSafeInteger(agent.daily_spend_cap_usd_micros) &&
    Number.isSafeInteger(agent.default_daily_spend_cap_usd_micros) &&
    typeof agent.daily_spend_cap_overridden === "boolean" &&
    typeof agent.enabled === "boolean" &&
    [agent.tools, agent.actions].every(
      (items) => Array.isArray(items) && items.every((item) => typeof item === "string"),
    ) &&
    isAgentActor(agent.owner_user_id)
  );
}

function isPlatformAgentBrake(value: unknown): value is PlatformAgentBrake {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const brake = value as Partial<PlatformAgentBrake>;
  return (
    typeof brake.reason === "string" &&
    typeof brake.engaged_at === "string" &&
    Number.isFinite(Date.parse(brake.engaged_at)) &&
    isAgentActor(brake.engaged_by_user_id)
  );
}

export async function getPlatformAgents() {
  const result = await apiFetch<unknown>("/admin/agents");
  if (!result || typeof result !== "object" || Array.isArray(result))
    throw new Error("Invalid Agent controls response");
  const controls = result as { agents: PlatformAgent[]; brake?: PlatformAgentBrake };
  if (
    !Array.isArray(controls.agents) ||
    !controls.agents.every(isPlatformAgent) ||
    (controls.brake !== undefined && !isPlatformAgentBrake(controls.brake))
  )
    throw new Error("Invalid Agent controls response");
  return controls;
}

export function usePlatformAgents() {
  return useQuery({
    queryKey: queryKeys.admin.agents,
    queryFn: getPlatformAgents,
    enabled: useOperator(),
  });
}

export function usePlatformAgentSwitch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ name, ...body }: { name: string; enabled: boolean; note: string }) =>
      apiFetch<PlatformAgent>(
        `/admin/agents/${encodeURIComponent(name)}/enabled`,
        send("PUT", body),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.admin.agents }),
  });
}

export const MAX_AGENT_SPEND_CAP_MICROS = SetPlatformAgentSpendCapBodyDailySpendCapUsdMicrosMaximum;

export function usePlatformAgentSpendCap() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      name,
      ...body
    }: {
      name: string;
      daily_spend_cap_usd_micros: number | null;
      note: string;
    }) =>
      apiFetch<unknown>(
        `/admin/agents/${encodeURIComponent(name)}/spend-cap`,
        send("PUT", body),
      ).then((agent) => (isPlatformAgent(agent) && agent.name === name ? agent : undefined)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.admin.agents }),
  });
}

export type PlatformSettings = {
  judge_panel: { enabled: boolean; reason?: string; set_by_user_id?: string; set_at?: string };
  injection_check: {
    enabled: boolean;
    credits_per_million_tokens?: number;
    reason?: string;
    set_at?: string;
  };
};

export async function getPlatformSettings() {
  const result = await apiFetch<unknown>("/admin/settings");
  if (!isPlatformSettings(result)) throw new Error("Invalid platform settings response");
  return result;
}

function isSetting(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const setting = value as Record<string, unknown>;
  return (
    (setting.reason === undefined || typeof setting.reason === "string") &&
    (setting.set_at === undefined ||
      (typeof setting.set_at === "string" && Number.isFinite(Date.parse(setting.set_at)))) &&
    (setting.set_by_user_id === undefined ||
      (typeof setting.set_by_user_id === "string" &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          setting.set_by_user_id,
        )))
  );
}

function isPlatformSettings(value: unknown): value is PlatformSettings {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const { judge_panel: panel, injection_check: check } = value as Partial<PlatformSettings>;
  return (
    isSetting(panel) &&
    typeof panel.enabled === "boolean" &&
    isSetting(check) &&
    typeof check.enabled === "boolean" &&
    (check.credits_per_million_tokens === undefined ||
      (Number.isInteger(check.credits_per_million_tokens) && check.credits_per_million_tokens > 0))
  );
}

export function usePlatformSettings() {
  return useQuery({
    queryKey: queryKeys.admin.settings,
    queryFn: getPlatformSettings,
    enabled: useOperator(),
  });
}

export function useInjectionCheckSwitch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { enabled: boolean; credits_per_million_tokens: number; note: string }) =>
      apiFetch<unknown>("/admin/settings/injection-check", send("PUT", body)),
    onSuccess: (settings) => {
      if (isPlatformSettings(settings)) {
        queryClient.setQueryData(queryKeys.admin.settings, settings);
        return;
      }
      return queryClient.invalidateQueries({ queryKey: queryKeys.admin.settings });
    },
  });
}

export type MCPTool = {
  id: string;
  reference: string;
  server: string;
  tool: string;
  purpose: string;
  parameters: string;
  server_url: string;
  reason: string;
  created_at: string;
  retired_at?: string;
  retire_reason?: string;
};

const MCP_TOOL_TEXT_FIELDS = [
  "id",
  "reference",
  "server",
  "tool",
  "purpose",
  "parameters",
  "server_url",
  "reason",
] as const;

function isMCPTool(value: unknown): value is MCPTool {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const tool = value as Record<string, unknown>;
  const retired = tool.retired_at !== undefined || tool.retire_reason !== undefined;
  return (
    MCP_TOOL_TEXT_FIELDS.every((field) => typeof tool[field] === "string") &&
    typeof tool.created_at === "string" &&
    Number.isFinite(Date.parse(tool.created_at)) &&
    (!retired ||
      (typeof tool.retired_at === "string" &&
        Number.isFinite(Date.parse(tool.retired_at)) &&
        typeof tool.retire_reason === "string"))
  );
}

export async function getMCPTools() {
  const result = await apiFetch<unknown>("/admin/mcp-tools");
  const tools = (result as { tools?: unknown } | null)?.tools;
  if (!Array.isArray(tools) || !tools.every(isMCPTool)) {
    throw new Error("Invalid MCP tool list response");
  }
  return tools;
}

export function useMCPTools() {
  return useQuery({
    queryKey: queryKeys.admin.mcpTools,
    queryFn: getMCPTools,
    enabled: useOperator(),
  });
}

export type MCPToolDraft = Pick<
  MCPTool,
  "server" | "tool" | "purpose" | "parameters" | "server_url"
> & {
  note: string;
};

export function useAddMCPTool() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: MCPToolDraft) => apiFetch<unknown>("/admin/mcp-tools", send("POST", body)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.admin.mcpTools }),
  });
}

export function useRetireMCPTool() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, note }: { id: string; note: string }) =>
      apiFetch<unknown>(
        `/admin/mcp-tools/${encodeURIComponent(id)}/retire`,
        send("POST", { note }),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.admin.mcpTools }),
  });
}

export function useJudgePanelSwitch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { enabled: boolean; note: string }) =>
      apiFetch<unknown>("/admin/settings/judge-panel", send("PUT", body)),
    onSuccess: (settings) => {
      if (isPlatformSettings(settings)) {
        queryClient.setQueryData(queryKeys.admin.settings, settings);
        return;
      }
      return queryClient.invalidateQueries({ queryKey: queryKeys.admin.settings });
    },
  });
}

export type RunSettings = {
  continuation_rounds: {
    rounds: number;
    min: number;
    max: number;
    reason?: string;
    set_by_user_id?: string;
    set_at?: string;
  };
  tokens_per_minute: {
    limit: number;
    default_limit: number;
    min: number;
    max: number;
    reason?: string;
    set_by_user_id?: string;
    set_at?: string;
  };
  model_budget: {
    credits: number;
    default_credits: number;
    min_credits: number;
    max_credits: number;
    reason?: string;
    set_by_user_id?: string;
    set_at?: string;
  };
};

export async function getRunSettings() {
  const result = await apiFetch<unknown>("/admin/settings/runs");
  if (!isRunSettings(result)) throw new Error("Invalid run settings response");
  return result;
}

function isNumericSetting(value: unknown, fields: string[]) {
  return isSetting(value) && fields.every((field) => Number.isSafeInteger(value[field]));
}

function isRunSettings(value: unknown): value is RunSettings {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const settings = value as Partial<RunSettings>;
  return (
    isNumericSetting(settings.continuation_rounds, ["rounds", "min", "max"]) &&
    isNumericSetting(settings.model_budget, [
      "credits",
      "default_credits",
      "min_credits",
      "max_credits",
    ]) &&
    isNumericSetting(settings.tokens_per_minute, ["limit", "default_limit", "min", "max"])
  );
}

function reconcileRunSettings(queryClient: ReturnType<typeof useQueryClient>, settings: unknown) {
  if (isRunSettings(settings)) {
    queryClient.setQueryData(queryKeys.admin.runSettings, settings);
    return;
  }
  return queryClient.invalidateQueries({ queryKey: queryKeys.admin.runSettings });
}

export function useRunSettings() {
  return useQuery({
    queryKey: queryKeys.admin.runSettings,
    queryFn: getRunSettings,
    enabled: useOperator(),
  });
}

export function useContinuationRounds() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { rounds: number; note: string }) =>
      apiFetch<unknown>("/admin/settings/runs/continuation-rounds", send("PUT", body)),
    onSuccess: (settings) => reconcileRunSettings(queryClient, settings),
  });
}

export function useRunModelBudget() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { credits?: number; note: string }) =>
      apiFetch<unknown>(
        "/admin/settings/runs/model-budget",
        send(body.credits === undefined ? "DELETE" : "PUT", body),
      ),
    onSuccess: (settings) => reconcileRunSettings(queryClient, settings),
  });
}

export function useRunTokensPerMinute() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { limit?: number; note: string }) =>
      apiFetch<unknown>(
        "/admin/settings/runs/tokens-per-minute",
        send(body.limit === undefined ? "DELETE" : "PUT", body),
      ),
    onSuccess: (settings) => reconcileRunSettings(queryClient, settings),
  });
}

export function usePlatformAgentBrake(method: "PUT" | "DELETE") {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { note: string }) =>
      apiFetch<PlatformAgentBrake | undefined>("/admin/agents/brake", send(method, body)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.admin.agents }),
  });
}

export function usePlatformAgentRuns() {
  return useQuery({
    queryKey: queryKeys.admin.agentRuns,
    queryFn: () => apiFetch<{ runs: PlatformAgentRun[]; total: number }>("/admin/agents/runs"),
    enabled: useOperator(),
    refetchInterval: (query) =>
      !isLastingReadFailure(query.state.error) &&
      query.state.data?.runs.some((run) => run.status === "running")
        ? AGENT_RUN_POLL_MS
        : false,
  });
}

export function usePlatformAgentRun(id: string) {
  return useQuery({
    queryKey: queryKeys.admin.agentRun(id),
    queryFn: () => apiFetch<PlatformAgentRun>(`/admin/agents/runs/${encodeURIComponent(id)}`),
    enabled: useOperator(),
    refetchInterval: (query) =>
      !isLastingReadFailure(query.state.error) && query.state.data?.status === "running"
        ? AGENT_RUN_POLL_MS
        : false,
  });
}

export type FindingStatus = "open" | "acknowledged" | "resolved" | "dismissed" | "recovered";

export type PlatformAgentFinding = {
  id: string;
  agent: string;
  status: FindingStatus;
  title: string;
  cites: string[];
  assignee_user_id?: string;
  first_seen_at: string;
  last_seen_at: string;
  seen_count: number;
  status_changed_at: string;
};

export type PlatformAgentFindingEvent = {
  seq: number;
  kind: "opened" | "seen" | "reopened" | "recovered" | "acknowledged" | "resolved" | "dismissed";
  run_id?: string;
  operator_user_id?: string;
  text?: string;
  evidence?: Record<string, unknown>;
  note?: string;
  occurred_at: string;
};

export function usePlatformAgentFindings(status?: FindingStatus) {
  return useInfiniteQuery({
    queryKey: queryKeys.admin.agentFindingList(status ?? "live"),
    initialPageParam: "",
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams();
      if (status) params.set("status", status);
      if (pageParam) params.set("cursor", pageParam);
      const query = params.toString();
      return apiFetch<{
        findings: PlatformAgentFinding[];
        counts: Record<FindingStatus, number>;
        next_cursor?: string;
      }>(`/admin/agents/findings${query ? `?${query}` : ""}`);
    },
    getNextPageParam: (last) => last.next_cursor,
    enabled: useOperator(),
  });
}

export function canKeepLoadedFindings(error: Error | null, isFetchNextPageError: boolean) {
  return (
    isFetchNextPageError &&
    !(error instanceof ApiError && error.status >= 400 && error.status < 500)
  );
}

export function usePlatformAgentFinding(id: string) {
  return useQuery({
    queryKey: queryKeys.admin.agentFinding(id),
    queryFn: () =>
      apiFetch<{ finding: PlatformAgentFinding; events: PlatformAgentFindingEvent[] }>(
        `/admin/agents/findings/${encodeURIComponent(id)}`,
      ),
    enabled: useOperator(),
  });
}

export function useMoveFinding() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; status: FindingStatus; note: string }) =>
      apiFetch<undefined>(
        `/admin/agents/findings/${encodeURIComponent(id)}/status`,
        send("PUT", body),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.admin.agentFindings }),
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.admin.agentFindings });
    },
  });
}

export type ProposalStatus =
  "proposed" | "approved" | "rejected" | "expired" | "running" | "succeeded" | "failed";

export type PlatformAgentProposal = {
  id: string;
  agent: string;
  action: string;
  tier: "read_only" | "reversible" | "destructive";
  reason: string;
  status: ProposalStatus;
  proposed_at: string;
  expires_at: string;
  finished_at?: string;
};

export type PlatformAgentProposalDetail = PlatformAgentProposal & {
  run_id: string;
  cites: string[];
  preview: {
    counts: {
      key: string;
      count: number;
      at_most: boolean;
      unit?: string;
      batch_limit?: number;
    }[];
    batch_limit?: number;
  };
  decided_by_user_id?: string;
  decided_at?: string;
  decision_note?: string;
  started_at?: string;
  outcome?: string;
};

export type ProposalQueueView = "proposed" | "processing" | "closed";

function isProposalUuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  );
}

function isPlatformAgentProposal(value: unknown): value is PlatformAgentProposal {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proposal = value as Partial<PlatformAgentProposal>;
  return (
    isProposalUuid(proposal.id) &&
    [proposal.agent, proposal.action, proposal.reason].every((text) => typeof text === "string") &&
    ["read_only", "reversible", "destructive"].includes(proposal.tier ?? "") &&
    ["proposed", "approved", "rejected", "expired", "running", "succeeded", "failed"].includes(
      proposal.status ?? "",
    ) &&
    [proposal.proposed_at, proposal.expires_at].every(
      (at) => typeof at === "string" && Number.isFinite(Date.parse(at)),
    ) &&
    (proposal.finished_at === undefined ||
      (typeof proposal.finished_at === "string" &&
        Number.isFinite(Date.parse(proposal.finished_at))))
  );
}

function isProposalPreview(value: unknown): value is PlatformAgentProposalDetail["preview"] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const preview = value as Partial<PlatformAgentProposalDetail["preview"]>;
  return (
    Array.isArray(preview.counts) &&
    preview.counts.every((item: unknown) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return false;
      const count = item as Partial<PlatformAgentProposalDetail["preview"]["counts"][number]>;
      return (
        typeof count.key === "string" &&
        Number.isSafeInteger(count.count) &&
        typeof count.at_most === "boolean" &&
        (count.unit === undefined ||
          (typeof count.unit === "string" && count.unit.trim().length > 0)) &&
        (count.batch_limit === undefined ||
          (count.unit !== undefined &&
            Number.isInteger(count.batch_limit) &&
            count.batch_limit >= 1 &&
            count.batch_limit <= 2147483647))
      );
    }) &&
    (preview.batch_limit === undefined || Number.isSafeInteger(preview.batch_limit))
  );
}

export async function getPlatformAgentProposals(
  view: ProposalQueueView,
  offset: number,
): Promise<{ proposals: PlatformAgentProposal[]; total: number }> {
  const result = await apiFetch<unknown>(`/admin/agents/proposals?view=${view}&offset=${offset}`);
  if (!result || typeof result !== "object" || Array.isArray(result))
    throw new Error("Invalid proposal queue response");
  const page = result as { proposals?: unknown; total: number };
  if (
    !Array.isArray(page.proposals) ||
    !page.proposals.every(isPlatformAgentProposal) ||
    !Number.isSafeInteger(page.total) ||
    page.total < 0 ||
    (page.proposals.length > 0 && offset + page.proposals.length > page.total)
  )
    throw new Error("Invalid proposal queue response");
  return result as { proposals: PlatformAgentProposal[]; total: number };
}

export async function getPlatformAgentProposal(id: string): Promise<PlatformAgentProposalDetail> {
  const result = await apiFetch<unknown>(`/admin/agents/proposals/${encodeURIComponent(id)}`);
  const detail = result as Partial<PlatformAgentProposalDetail>;
  if (
    !isPlatformAgentProposal(result) ||
    result.id.toLowerCase() !== id.toLowerCase() ||
    !isProposalUuid(detail.run_id) ||
    !Array.isArray(detail.cites) ||
    !detail.cites.every((cite) => typeof cite === "string") ||
    !isProposalPreview(detail.preview) ||
    !isAgentActor(detail.decided_by_user_id) ||
    ![detail.decided_at, detail.started_at].every(
      (at) => at === undefined || (typeof at === "string" && Number.isFinite(Date.parse(at))),
    ) ||
    ![detail.decision_note, detail.outcome].every(
      (text) => text === undefined || typeof text === "string",
    )
  )
    throw new Error("Invalid proposal detail response");
  return result as PlatformAgentProposalDetail;
}

export function usePlatformAgentProposals(view: ProposalQueueView = "proposed", offset = 0) {
  return useQuery({
    queryKey: queryKeys.admin.agentProposalPage(view, offset),
    queryFn: () => getPlatformAgentProposals(view, offset),
    enabled: useOperator(),
  });
}

export function usePlatformAgentProposal(id: string) {
  return useQuery({
    queryKey: queryKeys.admin.agentProposal(id),
    queryFn: () => getPlatformAgentProposal(id),
    enabled: useOperator(),
  });
}

export function useDecideProposal() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; decision: "approve" | "reject"; note: string }) =>
      apiFetch<undefined>(
        `/admin/agents/proposals/${encodeURIComponent(id)}/decision`,
        send("PUT", body),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.admin.agentProposals }),
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.admin.agentProposals });
    },
  });
}

export function usePlatformAgentSteps(run: string, live = false) {
  return useQuery({
    queryKey: queryKeys.admin.agentSteps(run),
    queryFn: () =>
      apiFetch<{ steps: PlatformAgentStep[] }>(
        `/admin/agents/runs/${encodeURIComponent(run)}/steps`,
      ),
    enabled: useOperator(),
    refetchInterval: (query) =>
      live && !isLastingReadFailure(query.state.error) ? AGENT_RUN_POLL_MS : false,
  });
}

export type DailyCount = { day: string; key: string; count: number };
export type DailyAmount = DailyCount & { total: number };
export type Trend<B extends DailyCount = DailyCount> = { from: string; to: string; buckets: B[] };
export type CreditTrend = Trend<DailyAmount> & { balance_total: number };
export type FunnelStage = { key: string; label: string; grain: string };
export type FunnelTrend = Trend & { stages: FunnelStage[] };
export type JourneyPeriod = {
  searched: number;
  downloaded: number;
  within_promise: number;
  median_minutes?: number;
};
export type JourneyTrend = Trend & {
  promise_minutes: number;
  journey_window_hours: number;
  period: JourneyPeriod;
};
export type TrendDays = 7 | 30 | 90;
export const TREND_DAYS: TrendDays[] = [7, 30, 90];

type TrendResponses = {
  cost: Trend<DailyAmount>;
  credits: CreditTrend;
  runs: Trend;
  "operator-actions": Trend;
  funnel: FunnelTrend;
  journeys: JourneyTrend;
};

export async function getTrend<P extends keyof TrendResponses>(path: P, days: TrendDays) {
  const result = await apiFetch<unknown>(`/admin/trends/${path}?days=${days}`);
  if (!isTrendResponse(result, path)) throw new Error("Invalid trend response");
  return result;
}

function isTrendDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(date) && new Date(date).toISOString().slice(0, 10) === value;
}

function isTrendBucket(value: unknown, amount: boolean): value is DailyCount | DailyAmount {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const bucket = value as Partial<DailyAmount>;
  return (
    isTrendDate(bucket.day) &&
    typeof bucket.key === "string" &&
    Number.isSafeInteger(bucket.count) &&
    (!amount || Number.isSafeInteger(bucket.total))
  );
}

function isFunnelStage(value: unknown): value is FunnelStage {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const stage = value as Partial<FunnelStage>;
  return [stage.key, stage.label, stage.grain].every((field) => typeof field === "string");
}

function isJourneyPeriod(value: unknown): value is JourneyPeriod {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const period = value as Partial<JourneyPeriod>;
  return (
    [period.searched, period.downloaded, period.within_promise].every(Number.isSafeInteger) &&
    (period.median_minutes === undefined ||
      (typeof period.median_minutes === "number" && Number.isFinite(period.median_minutes)))
  );
}

function isTrendResponse<P extends keyof TrendResponses>(
  value: unknown,
  path: P,
): value is TrendResponses[P] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const trend = value as Partial<CreditTrend & FunnelTrend & JourneyTrend>;
  if (
    !isTrendDate(trend.from) ||
    !isTrendDate(trend.to) ||
    !Array.isArray(trend.buckets) ||
    !trend.buckets.every((bucket) => isTrendBucket(bucket, path === "cost" || path === "credits"))
  )
    return false;
  if (path === "credits") return Number.isSafeInteger(trend.balance_total);
  if (path === "funnel") return Array.isArray(trend.stages) && trend.stages.every(isFunnelStage);
  if (path === "journeys")
    return (
      Number.isSafeInteger(trend.promise_minutes) &&
      Number.isSafeInteger(trend.journey_window_hours) &&
      isJourneyPeriod(trend.period)
    );
  return true;
}

export function useTrend<P extends keyof TrendResponses>(path: P, days: TrendDays) {
  return useQuery({
    queryKey: queryKeys.admin.trend(path, days),
    queryFn: () => getTrend(path, days),
    enabled: useOperator(),
    refetchOnWindowFocus: false,
  });
}

export function daysOf(from: string, to: string): string[] {
  const days: string[] = [];
  const end = Date.parse(`${to}T00:00:00Z`);
  for (let at = Date.parse(`${from}T00:00:00Z`); at <= end; at += 86_400_000) {
    days.push(new Date(at).toISOString().slice(0, 10));
  }
  return days;
}

export type TrendSeries = { key: string; counts: number[]; values: number[] };

export function seriesOf<B extends DailyCount>(trend: Trend<B>, value: (bucket: B) => number) {
  const days = daysOf(trend.from, trend.to);
  const at = new Map(days.map((day, index) => [day, index]));
  const series = new Map<string, TrendSeries>();
  for (const bucket of trend.buckets) {
    const index = at.get(bucket.day);
    if (index === undefined) continue;
    const row = series.get(bucket.key) ?? {
      key: bucket.key,
      counts: days.map(() => 0),
      values: days.map(() => 0),
    };
    row.counts[index] += bucket.count;
    row.values[index] += value(bucket);
    series.set(bucket.key, row);
  }
  return { days, series: [...series.values()].sort((a, b) => a.key.localeCompare(b.key)) };
}

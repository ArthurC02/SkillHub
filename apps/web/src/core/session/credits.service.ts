import { useEffect, useRef } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "../api/client";
import { queryKeys } from "../api/queryKeys";

export interface CreditEstimate {
  low_credits: number;
  high_credits: number;
  sample_size: number;
  estimated: boolean;
}

export interface CreditBalance {
  balance_credits: number;
  debt_floor_credits: number;
  estimated_session: CreditEstimate;
  can_start: boolean;
  block_reason?: string;
}

export async function getCredits(): Promise<CreditBalance> {
  const result = await apiFetch<unknown>("/me/credits");
  if (!isCreditBalance(result)) throw new Error("Invalid credit balance response");
  return result;
}

function isCreditBalance(value: unknown): value is CreditBalance {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const balance = value as Partial<CreditBalance>;
  const estimate = balance.estimated_session;
  return (
    Number.isSafeInteger(balance.balance_credits) &&
    Number.isSafeInteger(balance.debt_floor_credits) &&
    !!estimate &&
    typeof estimate === "object" &&
    !Array.isArray(estimate) &&
    [estimate.low_credits, estimate.high_credits, estimate.sample_size].every(
      Number.isSafeInteger,
    ) &&
    typeof estimate.estimated === "boolean" &&
    typeof balance.can_start === "boolean" &&
    (balance.block_reason === undefined || typeof balance.block_reason === "string")
  );
}

export function useCredits() {
  return useQuery({
    queryKey: queryKeys.credits,
    queryFn: getCredits,
  });
}

export function useCreditsRereadWhenSessionCloses(hasSession: boolean) {
  const client = useQueryClient();
  const hadSession = useRef(hasSession);
  useEffect(() => {
    if (hadSession.current && !hasSession)
      void client.invalidateQueries({ queryKey: queryKeys.credits });
    hadSession.current = hasSession;
  }, [client, hasSession]);
}

export interface CreditStatementEntry {
  id: string;
  kind: "debit" | "grant" | "topup" | "adjustment";
  label: string;
  delta_credits: number;
  estimated: boolean;
  created_at: string;
  run_id?: string;
}

export interface CreditStatement {
  entries: CreditStatementEntry[];
  next_before?: string;
  note: string;
}

export async function getCreditStatement(before = ""): Promise<CreditStatement> {
  const result = await apiFetch<unknown>(
    before ? `/me/credits/entries?before=${encodeURIComponent(before)}` : "/me/credits/entries",
  );
  if (!isCreditStatement(result, before)) throw new Error("Invalid credit statement response");
  return result;
}

function isCreditStatement(value: unknown, before: string): value is CreditStatement {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const statement = value as Partial<CreditStatement>;
  return (
    Array.isArray(statement.entries) &&
    statement.entries.every(isStatementEntry) &&
    new Set(statement.entries.map((entry) => entry.id.toLowerCase())).size ===
      statement.entries.length &&
    typeof statement.note === "string" &&
    (statement.next_before === undefined ||
      (typeof statement.next_before === "string" &&
        statement.next_before.trim() !== "" &&
        statement.next_before !== before))
  );
}

function isStatementEntry(value: unknown): value is CreditStatementEntry {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const entry = value as Partial<CreditStatementEntry>;
  return (
    isCreditUUID(entry.id) &&
    ["debit", "grant", "topup", "adjustment"].includes(entry.kind ?? "") &&
    typeof entry.label === "string" &&
    Number.isSafeInteger(entry.delta_credits) &&
    typeof entry.estimated === "boolean" &&
    typeof entry.created_at === "string" &&
    Number.isFinite(Date.parse(entry.created_at)) &&
    (entry.run_id === undefined || isCreditUUID(entry.run_id))
  );
}

function isCreditUUID(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  );
}

export function useCreditStatement() {
  return useInfiniteQuery({
    queryKey: queryKeys.creditStatement,
    initialPageParam: "",
    queryFn: ({ pageParam }) => getCreditStatement(pageParam),
    getNextPageParam: (last) => last.next_before,
  });
}

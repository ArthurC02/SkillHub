import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "../../core/api/client";
import { queryKeys } from "../../core/api/queryKeys";
import { readCreationTrace } from "./creation-trace.model";

export function useCreationTrace(id: string, revision: number, after: number) {
  return useQuery({
    queryKey: queryKeys.creation.trace(id, revision, after),
    queryFn: async () =>
      readCreationTrace(
        await apiFetch<unknown>(
          `/creation-sessions/${encodeURIComponent(id)}/trace?after=${after}`,
        ),
        id,
        after,
        revision,
      ),
    gcTime: 0,
  });
}

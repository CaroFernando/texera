import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AgentRun } from "@texera-v2/protocol";
import { AgentConflictError } from "@/lib/api/agent-state";
import { approveRun, cancelRun, denyRun, getRun, getRunResult, listRuns, type RunConflictBody } from "@/lib/api/runs";
import { putRun, runsKey, updateRuns } from "./runs";

export function useWorkflowRuns(wid: number) {
  return useQuery({ queryKey: runsKey(wid), queryFn: () => listRuns(wid) });
}

/** A run from the workflow's list. Falls back to fetching it when the list has not loaded it. */
export function useRun(wid: number, runId: string | null) {
  const list = useWorkflowRuns(wid);
  const cached = useMemo(() => list.data?.find(r => r.id === runId) ?? null, [list.data, runId]);
  const direct = useQuery({
    queryKey: ["agent-run", runId ?? ""],
    queryFn: () => getRun(runId as string),
    enabled: runId !== null && cached === null && list.isSuccess,
  });
  return cached ?? direct.data ?? null;
}

export function useRunResult(runId: string | null, operatorId: string | null) {
  return useQuery({
    queryKey: ["run-result", runId ?? "", operatorId ?? ""],
    queryFn: () => getRunResult(runId as string, operatorId as string),
    enabled: runId !== null && operatorId !== null,
  });
}

/** Approve, deny or cancel a run. A 409 that carries the current run stores it, so the card shows the real state. */
function useRunAction(action: (runId: string) => Promise<AgentRun>) {
  const queryClient = useQueryClient();
  return useMutation<AgentRun, Error, string>({
    mutationFn: action,
    onSuccess: run => updateRuns(queryClient, run.wid, runs => putRun(runs, run)),
    onError: error => {
      if (!(error instanceof AgentConflictError)) return;
      const run = (error.body as RunConflictBody).run;
      if (run) updateRuns(queryClient, run.wid, runs => putRun(runs, run));
    },
  });
}

export function useApproveRun() {
  return useRunAction(approveRun);
}

export function useDenyRun() {
  return useRunAction(denyRun);
}

export function useCancelRun() {
  return useRunAction(cancelRun);
}

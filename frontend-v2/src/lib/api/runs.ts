import { AgentRunSchema, RunResultSchema, type AgentRun, type RunResult } from "@texera-v2/protocol";
import { z } from "zod";
import { call, callWithConflict } from "./agent-state";

/** Body of a 409 on approve/deny/cancel. `run` is the current run when the server sends it. */
export const RunConflictSchema = z.object({ message: z.string().optional(), run: AgentRunSchema.optional() });
export type RunConflictBody = z.infer<typeof RunConflictSchema>;

const RunsSchema = z.array(AgentRunSchema);

/** Agent runs of a workflow, newest first. */
export function listRuns(wid: number): Promise<AgentRun[]> {
  return call(`/api/v2/workflows/${wid}/runs`, "GET", RunsSchema);
}

export function getRun(runId: string): Promise<AgentRun> {
  return call(`/api/v2/runs/${encodeURIComponent(runId)}`, "GET", AgentRunSchema);
}

/** Result rows of one operator of a finished run. */
export function getRunResult(runId: string, operatorId: string): Promise<RunResult> {
  const query = new URLSearchParams({ operatorId });
  return call(`/api/v2/runs/${encodeURIComponent(runId)}/result?${query.toString()}`, "GET", RunResultSchema);
}

/** Approve, deny and cancel answer 409 when the run is no longer in the state they need. */
export function approveRun(runId: string): Promise<AgentRun> {
  return callWithConflict(
    `/api/v2/runs/${encodeURIComponent(runId)}/approve`,
    "POST",
    AgentRunSchema,
    RunConflictSchema,
  );
}

export function denyRun(runId: string): Promise<AgentRun> {
  return callWithConflict(`/api/v2/runs/${encodeURIComponent(runId)}/deny`, "POST", AgentRunSchema, RunConflictSchema);
}

export function cancelRun(runId: string): Promise<AgentRun> {
  return callWithConflict(
    `/api/v2/runs/${encodeURIComponent(runId)}/cancel`,
    "POST",
    AgentRunSchema,
    RunConflictSchema,
  );
}

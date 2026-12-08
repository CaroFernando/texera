import type { QueryClient } from "@tanstack/react-query";
import {
  isRunOpen,
  type AgentRun,
  type RunFrame,
  type RunOperatorSummary,
  type ServerFrame,
} from "@texera-v2/protocol";

/** Query key of a workflow's agent runs. Separate from the agent state (proposals, locks, ...). */
export const runsKey = (wid: number) => ["agent-runs", wid] as const;
/** Prefix of every workflow's runs, for invalidation. */
export const runsRoot = ["agent-runs"] as const;

export function isRunFrame(frame: ServerFrame): frame is RunFrame {
  return frame.type === "run.created" || frame.type === "run.updated";
}

/** Newest first: by creation time, then by number. */
function newestFirst(a: AgentRun, b: AgentRun): number {
  return Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.number - a.number;
}

/** Inserts or replaces a run, keeping newest-first order. */
export function putRun(runs: AgentRun[], run: AgentRun): AgentRun[] {
  return [run, ...runs.filter(r => r.id !== run.id)].sort(newestFirst);
}

/** Applies a pure update to a workflow's cached runs. Runs that are not cached are left alone. */
export function updateRuns(qc: QueryClient, wid: number, update: (runs: AgentRun[]) => AgentRun[]): void {
  qc.setQueryData<AgentRun[]>(runsKey(wid), runs => (runs ? update(runs) : runs));
}

/** Applies one run frame to the cached runs. */
export function applyRunFrame(qc: QueryClient, frame: RunFrame): void {
  updateRuns(qc, frame.run.wid, runs => putRun(runs, frame.run));
}

/** The newest run that has ended (no longer pending, queued or running). */
export function lastFinishedRun(runs: AgentRun[]): AgentRun | null {
  return [...runs].sort(newestFirst).find(r => !isRunOpen(r.status)) ?? null;
}

export interface RunOperatorStats {
  rowsIn: number;
  rowsOut: number;
  state: string;
  error: string | null;
}

/** Per-operator counts of a run, for the canvas overlay. */
export function runStatsByOperator(run: AgentRun | null): Record<string, RunOperatorStats> {
  if (!run) return {};
  const out: Record<string, RunOperatorStats> = {};
  for (const [operatorId, summary] of Object.entries(run.operators)) {
    out[operatorId] = toStats(summary);
  }
  return out;
}

function toStats(summary: RunOperatorSummary): RunOperatorStats {
  return { rowsIn: summary.inputTuples, rowsOut: summary.outputTuples, state: summary.state, error: summary.error };
}

/**
 * What the agent runtime needs from the runs module (agent runs). Implemented by src/runs/service.ts; the agent's
 * runWorkflow tool and the runner depend only on this interface.
 */
import type { AgentRun, WorkflowContent } from "@texera-v2/protocol";

export interface RunRequestInput {
  wid: number;
  chatId: string;
  turnId: string;
  /** The agent reply that presents the run card. */
  messageId: string;
  /** Where the follow-up report goes: the reply's thread root, or the reply itself when it is a channel message. */
  threadRootId: string | null;
  agent: { handle: string; name: string };
  requestedBy: { uid: number; name: string };
  /** Token of the requesting user; the run executes as this user. */
  token: string;
  /** Computing unit from the trigger message's context; when absent the service picks the user's running unit. */
  cuid?: number;
  reason: string;
  targetOperatorIds: string[];
  /** Live workflow content (draft edits are NOT included: runs use what is on the canvas). */
  content: WorkflowContent;
}

export type RunRequestResult =
  | { ok: true; run: AgentRun }
  | { ok: false; reason: "no_computing_unit" | "run_disabled" | "too_many_runs" | "empty_workflow"; message: string };

/** Called when a run ends (completed, failed, timed_out); the agent posts a follow-up report. */
export type RunEndedHandler = (run: AgentRun, ctx: { threadRootId: string | null; token: string }) => void;

export interface RunPort {
  /**
   * Creates a run. settings.run "ask" → status "pending_approval" (a writer approves in the chat); "auto" → "queued"
   * and it starts right away; "off" → { ok:false, run_disabled }. Read-only requesters always need approval.
   * Enforces settings.runMaxPerTurn per turn. Publishes run.created on workflow:<wid>.
   */
  request(input: RunRequestInput): Promise<RunRequestResult>;
  /** Registers the follow-up handler (the runner). */
  onRunEnded(handler: RunEndedHandler): void;
}

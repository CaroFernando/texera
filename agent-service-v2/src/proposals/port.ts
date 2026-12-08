/**
 * What the agent runtime needs from the proposals module (M5). Implemented by src/proposals/service.ts;
 * the agent tools and runner depend only on this interface.
 */
import type {
  AgentDraft,
  AutonomySettings,
  Command,
  Lock,
  Proposal,
  ProposalOrigin,
  WorkflowContent,
} from "@texera-v2/protocol";

export interface TurnHolder {
  turnId: string;
  agentName: string;
}

export type LockResult =
  | { ok: true }
  | { ok: false; operatorId: string; heldBy: { kind: "proposal" | "turn"; id: string; agentName: string } };

export interface DraftInput {
  wid: number;
  chatId: string;
  turnId: string;
  /** The agent reply message that presents the proposal. */
  messageId: string;
  agent: { handle: string; name: string };
  requestedBy: { uid: number; name: string };
  /** Token of the user whose message started the turn (used to apply in "auto" mode). */
  token: string;
  title: string;
  commands: Command[];
  /** Workflow content the commands were validated against (before the draft). */
  draftContent: WorkflowContent;
  /**
   * Mode the runner decided for this turn. "propose" always wins (e.g. read-only requesters); "auto" applies
   * only when the workflow's settings also say edit: "auto". Absent → follow the settings.
   */
  mode?: "propose" | "auto";
  /** Group or private chat (spec 11). Absent → group. Stored on the proposal. */
  origin?: ProposalOrigin;
}

/**
 * Live drafts of running agent turns (task P1). In memory only. `update` replaces the turn's draft and publishes
 * `draft.updated` on workflow:<wid> (throttled per turn, ≤ 1 frame / 300 ms, the latest always sent); `clear` drops it
 * and publishes `draft.cleared` (idempotent: nothing is published for an unknown turn). `list` feeds
 * WorkflowAgentState.drafts.
 */
export interface DraftBoard {
  update(draft: AgentDraft): void;
  clear(wid: number, turnId: string): void;
  list(wid: number): AgentDraft[];
}

export interface ProposalPort {
  /** Effective autonomy settings of a workflow (defaults when never set). */
  settings(wid: number): Promise<AutonomySettings>;
  /** Current (unexpired) locks of a workflow. */
  locks(wid: number): Promise<Lock[]>;
  /**
   * Locks operators for a running turn. Idempotent for operators the same turn already holds. Fails (and
   * locks nothing) when any operator is held by another turn or proposal.
   */
  acquireTurnLocks(wid: number, operatorIds: string[], holder: TurnHolder): Promise<LockResult>;
  /** Releases every lock a turn holds (turn failed, was cancelled, or produced no proposal). */
  releaseTurnLocks(wid: number, turnId: string): Promise<void>;
  /**
   * Turns a finished turn's draft into a proposal:
   * - only `annotate` commands → annotations become active right away, proposal status "accepted" (mode "auto");
   * - settings.edit "propose" → status "pending"; the turn's locks move to the proposal (TTL LOCK_TTL_SECONDS);
   *   earlier pending proposals of the same chat+agent touching the same entities become "superseded";
   * - settings.edit "auto" → applied immediately (status "accepted", decided by the agent), locks released.
   * Publishes proposal/lock/annotation frames on workflow:<wid>.
   */
  createFromDraft(input: DraftInput): Promise<Proposal>;
}

import type { QueryClient } from "@tanstack/react-query";
import type {
  AgentDraft,
  Annotation,
  Lock,
  Proposal,
  ServerFrame,
  WorkflowAgentState,
  WorkflowFrame,
} from "@texera-v2/protocol";

/** Query key of a workflow's agent state. */
export const agentStateKey = (wid: number) => ["agent-state", wid] as const;
/** Prefix of every workflow's agent state, for invalidation. */
export const agentStateRoot = ["agent-state"] as const;

const WORKFLOW_FRAME_TYPES: ReadonlySet<string> = new Set([
  "proposal.created",
  "proposal.updated",
  "lock.acquired",
  "lock.released",
  "annotation.created",
  "annotation.updated",
  "settings.updated",
  "draft.updated",
  "draft.cleared",
]);

/** True for frames on the workflow topic (proposals, locks, annotations, settings, live drafts). */
export function isWorkflowFrame(frame: ServerFrame): frame is WorkflowFrame {
  return WORKFLOW_FRAME_TYPES.has(frame.type);
}

/** Newest first: by creation time, then by number. */
function newestFirst(a: Proposal, b: Proposal): number {
  return Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.number - a.number;
}

/** Inserts or replaces a proposal, keeping newest-first order. */
export function putProposal(state: WorkflowAgentState, proposal: Proposal): WorkflowAgentState {
  const others = state.proposals.filter(p => p.id !== proposal.id);
  return { ...state, proposals: [proposal, ...others].sort(newestFirst) };
}

/** Inserts or replaces the live draft of a turn (one draft per turn). */
export function putDraft(state: WorkflowAgentState, draft: AgentDraft): WorkflowAgentState {
  const exists = state.drafts.some(d => d.turnId === draft.turnId);
  const drafts = exists ? state.drafts.map(d => (d.turnId === draft.turnId ? draft : d)) : [...state.drafts, draft];
  return { ...state, drafts };
}

/** Removes the live draft of a turn, if any. */
export function removeDraft(state: WorkflowAgentState, turnId: string): WorkflowAgentState {
  return { ...state, drafts: state.drafts.filter(d => d.turnId !== turnId) };
}

/** Inserts or replaces an annotation. A resolved annotation is removed from the list. */
export function putAnnotation(state: WorkflowAgentState, annotation: Annotation): WorkflowAgentState {
  if (annotation.status === "resolved") {
    return { ...state, annotations: state.annotations.filter(a => a.id !== annotation.id) };
  }
  const exists = state.annotations.some(a => a.id === annotation.id);
  const annotations = exists
    ? state.annotations.map(a => (a.id === annotation.id ? annotation : a))
    : [...state.annotations, annotation];
  return { ...state, annotations };
}

/** Sets the lock on an operator, replacing any previous lock there. */
export function putLock(state: WorkflowAgentState, lock: Lock): WorkflowAgentState {
  return { ...state, locks: [...state.locks.filter(l => l.operatorId !== lock.operatorId), lock] };
}

export function removeLock(state: WorkflowAgentState, operatorId: string): WorkflowAgentState {
  return { ...state, locks: state.locks.filter(l => l.operatorId !== operatorId) };
}

/** Applies a pure update to a workflow's cached agent state. A state that is not cached is left alone. */
export function updateAgentState(
  qc: QueryClient,
  wid: number,
  update: (state: WorkflowAgentState) => WorkflowAgentState,
): void {
  qc.setQueryData<WorkflowAgentState>(agentStateKey(wid), s => (s ? update(s) : s));
}

/** Applies one workflow frame to the cached agent state. */
export function applyWorkflowFrame(qc: QueryClient, frame: WorkflowFrame): void {
  switch (frame.type) {
    case "proposal.created":
      // The proposal replaces the turn's live draft, so the canvas never shows both.
      updateAgentState(qc, frame.proposal.wid, s => removeDraft(putProposal(s, frame.proposal), frame.proposal.turnId));
      return;
    case "proposal.updated":
      updateAgentState(qc, frame.proposal.wid, s => putProposal(s, frame.proposal));
      return;
    case "draft.updated":
      updateAgentState(qc, frame.draft.wid, s => putDraft(s, frame.draft));
      return;
    case "draft.cleared":
      updateAgentState(qc, frame.wid, s => removeDraft(s, frame.turnId));
      return;
    case "lock.acquired":
      updateAgentState(qc, frame.lock.wid, s => putLock(s, frame.lock));
      return;
    case "lock.released":
      updateAgentState(qc, frame.wid, s => removeLock(s, frame.operatorId));
      return;
    case "annotation.created":
    case "annotation.updated":
      updateAgentState(qc, frame.annotation.wid, s => putAnnotation(s, frame.annotation));
      return;
    case "settings.updated":
      updateAgentState(qc, frame.wid, s => ({ ...s, settings: frame.settings }));
      return;
  }
}

/** Proposal with this id, if the state holds it. */
export function proposalById(state: WorkflowAgentState, id: string): Proposal | undefined {
  return state.proposals.find(p => p.id === id);
}

/** Proposals waiting for a decision, newest first. */
export function pendingProposals(state: WorkflowAgentState): Proposal[] {
  return state.proposals.filter(p => p.status === "pending");
}

/** Live drafts of running turns, oldest first (the order the canvas lays them out in). */
export function activeDrafts(state: WorkflowAgentState): AgentDraft[] {
  return [...state.drafts].sort((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt));
}

/** Who holds each locked operator, as a label for the canvas. */
export function locksByOperator(state: WorkflowAgentState): Record<string, { holderLabel: string }> {
  const out: Record<string, { holderLabel: string }> = {};
  for (const lock of state.locks) {
    out[lock.operatorId] = { holderLabel: holderLabel(state, lock) };
  }
  return out;
}

function holderLabel(state: WorkflowAgentState, lock: Lock): string {
  if (lock.holder.kind === "turn") return "working on a reply";
  const proposal = proposalById(state, lock.holder.id);
  return proposal ? `proposal #${proposal.number}` : "a proposal";
}

/** Annotations shown on the canvas (status active). Drafts belong to a pending proposal. */
export function activeAnnotations(state: WorkflowAgentState): Annotation[] {
  return state.annotations.filter(a => a.status === "active");
}

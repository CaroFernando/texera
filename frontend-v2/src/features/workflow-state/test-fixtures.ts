import {
  DEFAULT_AUTONOMY,
  GROUP_ORIGIN,
  type AgentDraft,
  type AgentRun,
  type Annotation,
  type Lock,
  type Proposal,
  type WorkflowAgentState,
} from "@texera-v2/protocol";

export function makeProposal(overrides: Partial<Proposal> & { id: string }): Proposal {
  return {
    wid: 7,
    chatId: "c1",
    messageId: null,
    turnId: "t1",
    agent: { handle: "texera", name: "Texera" },
    requestedBy: { uid: 2, name: "bob" },
    title: "Add column",
    commands: [],
    baseRevisions: {},
    status: "pending",
    mode: "propose",
    conflicts: [],
    decidedBy: null,
    decidedAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    number: 1,
    origin: GROUP_ORIGIN,
    ...overrides,
  };
}

export function makeDraft(overrides: Partial<AgentDraft> & { turnId: string }): AgentDraft {
  return {
    wid: 7,
    chatId: "c1",
    agent: { handle: "texera", name: "Texera" },
    requestedBy: { uid: 2, name: "bob" },
    origin: GROUP_ORIGIN,
    commands: [],
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

export function makeLock(overrides: Partial<Lock> & { operatorId: string }): Lock {
  return {
    wid: 7,
    holder: { kind: "turn", id: "t1", agentName: "Texera" },
    acquiredAt: "2026-01-01T00:00:00.000Z",
    expiresAt: "2026-01-01T00:30:00.000Z",
    ...overrides,
  };
}

export function makeAnnotation(overrides: Partial<Annotation> & { id: string }): Annotation {
  return {
    wid: 7,
    operatorId: "op1",
    kind: "note",
    text: "a note",
    author: { kind: "user", uid: 2, name: "bob" },
    proposalId: null,
    chatId: null,
    messageId: null,
    status: "active",
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

export function makeState(overrides: Partial<WorkflowAgentState> = {}): WorkflowAgentState {
  return {
    proposals: [],
    locks: [],
    annotations: [],
    settings: DEFAULT_AUTONOMY,
    drafts: [],
    canWrite: true,
    ...overrides,
  };
}

export function makeRun(overrides: Partial<AgentRun> & { id: string }): AgentRun {
  return {
    wid: 7,
    chatId: "c1",
    messageId: null,
    turnId: "t1",
    number: 1,
    agent: { handle: "texera", name: "Texera" },
    requestedBy: { uid: 2, name: "bob" },
    reason: "check the filter",
    cuid: 1,
    targetOperatorIds: [],
    status: "completed",
    operators: {},
    errors: [],
    decidedBy: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    startedAt: null,
    endedAt: null,
    ...overrides,
  };
}

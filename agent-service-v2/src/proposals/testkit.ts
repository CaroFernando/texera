import {
  applyCommands,
  collabRoomName,
  workflowTopic,
  type Command,
  type ServerFrame,
  type SessionUser,
  type WorkflowContent,
} from "@texera-v2/protocol";
import { createEventHub, type HubClient } from "../events/hub";
import { createMemoryChangeStore } from "../ledger/store";
import type { ChangeStore } from "../ledger/store";
import type { CollabState } from "../collab/server";
import { operator, workflow } from "../collab/fixtures";
import { TexeraError, type TexeraAccessClient, type TexeraClient } from "../texera/client";
import type { ProposalChatPort } from "../chat/system";
import type { AgentContext } from "../collab/server";
import { createProposalService, type ProposalService } from "./service";
import { createMemoryProposalRepo, type ProposalRepo } from "./repo";
import { createDraftBoard } from "./draft-board";
import type { DraftBoard } from "./port";
import type { WorkflowWriter, WriteResult } from "./writer";

export const WID = 42;
export const CHAT_ID = "11111111-1111-4111-8111-111111111111";
export const TURN_ID = "22222222-2222-4222-8222-222222222222";
export const MSG_ID = "33333333-3333-4333-8333-333333333333";
export const ANA: SessionUser = { uid: 1, name: "Ana", email: "ana@example.com", role: "REGULAR" };
export const BEN: SessionUser = { uid: 2, name: "Ben", email: "ben@example.com", role: "REGULAR" };
export const ANA_TOKEN = "token-ana";
export const BEN_TOKEN = "token-ben";
export const AGENT = { handle: "texera", name: "Texera" };

export const addOp = (id: string, rationale = `add ${id}`): Command => ({
  id: `add-${id}`,
  rationale,
  op: "addOperator",
  operator: operator(id),
  position: { x: 10, y: 20 },
});

export const setProps = (opId: string, set: Record<string, unknown>, rationale = `set ${opId}`): Command => ({
  id: `set-${opId}-${Object.keys(set).join("-")}`,
  rationale,
  op: "setProperties",
  operatorId: opId,
  set,
});

export const annotateOp = (opId: string, text: string): Command => ({
  id: `note-${opId}`,
  rationale: "",
  op: "annotate",
  operatorId: opId,
  text,
});

export const removeOp = (opId: string): Command => ({
  id: `rm-${opId}`,
  rationale: `remove ${opId}`,
  op: "removeOperator",
  operatorId: opId,
});

/** Texera stand-in: one workflow, per-token read-only flag, and a denied token. */
export interface FakeWorkflowState {
  content: WorkflowContent;
  readonlyTokens: Set<string>;
  deniedTokens: Set<string>;
  /** Name Texera reports as the owner. */
  ownerName: string;
}

export function fakeWorkflowTexera(content: WorkflowContent = workflow({ operators: [operator("a"), operator("b")] })) {
  const state: FakeWorkflowState = {
    content,
    readonlyTokens: new Set([BEN_TOKEN]),
    deniedTokens: new Set(),
    ownerName: ANA.name,
  };
  const texera: Pick<TexeraClient, "getWorkflow"> & Pick<TexeraAccessClient, "getOwnerName"> = {
    async getOwnerName(_wid, token) {
      if (state.deniedTokens.has(token)) throw new TexeraError(403, "denied");
      return state.ownerName;
    },
    async getWorkflow(wid, token) {
      if (state.deniedTokens.has(token)) throw new TexeraError(403, "denied");
      return {
        wid,
        name: "Demo",
        description: "",
        content: structuredClone(state.content),
        readonly: state.readonlyTokens.has(token),
      };
    },
  };
  return { state, texera };
}

/**
 * Writer stand-in: applies commands to the fake workflow content and records each call. `fail` makes it throw.
 */
export function fakeWriter(state: FakeWorkflowState) {
  const calls: { wid: number; token: string; user: SessionUser; commands: Command[]; agent: AgentContext }[] = [];
  /** Set `on` to make every write throw, as a failed persist would. */
  const failure = { on: false };
  const writer: WorkflowWriter = {
    async apply(wid, token, user, commands, agent): Promise<WriteResult> {
      calls.push({ wid, token, user, commands, agent });
      if (failure.on) throw new Error("write failed");
      const before = structuredClone(state.content);
      const result = applyCommands(state.content, commands);
      state.content = result.content;
      return { before, after: structuredClone(state.content), errors: result.errors };
    },
  };
  return { writer, calls, failure };
}

export interface Harness {
  service: ProposalService;
  repo: ProposalRepo;
  drafts: DraftBoard;
  texera: ReturnType<typeof fakeWorkflowTexera>;
  writer: ReturnType<typeof fakeWriter>;
  ledger: ChangeStore;
  frames: ServerFrame[];
  systemMessages: string[];
  attached: { messageId: string; proposalId: string }[];
  chatFailure: { on: boolean };
  clock: { now: Date };
  advance(seconds: number): void;
}

/** A service wired to in-memory parts. The clock is controllable so lock expiry can be tested. */
export function harness(content?: WorkflowContent): Harness {
  const clock = { now: new Date("2026-12-07T10:00:00.000Z") };
  const hub = createEventHub();
  const frames: ServerFrame[] = [];
  const sink: HubClient = { send: f => frames.push(f) };
  hub.subscribe(workflowTopic(WID), sink);

  const systemMessages: string[] = [];
  const attached: { messageId: string; proposalId: string }[] = [];
  /** Set `on` to make every chat write throw. */
  const chatFailure = { on: false };
  const chat: ProposalChatPort = {
    async postSystem(_chatId, text) {
      if (chatFailure.on) throw new Error("chat down");
      systemMessages.push(text);
    },
    async attachRun() {
      // Runs are not exercised through the proposal harness.
    },
    async attachProposal(messageId, proposalId) {
      if (chatFailure.on) throw new Error("chat down");
      attached.push({ messageId, proposalId });
    },
  };

  const texera = fakeWorkflowTexera(content);
  const writer = fakeWriter(texera.state);
  const repo = createMemoryProposalRepo();
  const ledgerStore = createMemoryChangeStore();
  const collabState = { rooms: new Map() } as unknown as Pick<CollabState, "rooms">;
  const drafts = createDraftBoard({ hub, now: () => clock.now, throttleMs: 300 });
  const service = createProposalService({
    repo,
    writer: writer.writer,
    chat,
    hub,
    texera: texera.texera,
    collabState,
    ledger: ledgerStore,
    drafts,
    now: () => clock.now,
  });
  return {
    service,
    repo,
    drafts,
    texera,
    writer,
    ledger: ledgerStore,
    frames,
    systemMessages,
    attached,
    chatFailure,
    clock,
    advance(seconds) {
      clock.now = new Date(clock.now.getTime() + seconds * 1000);
    },
  };
}

/** Draft input for createFromDraft, validated against the harness's current content. */
export function draftOf(h: Harness, commands: Command[], overrides: { token?: string; title?: string } = {}) {
  return {
    wid: WID,
    chatId: CHAT_ID,
    turnId: TURN_ID,
    messageId: MSG_ID,
    agent: AGENT,
    requestedBy: { uid: ANA.uid, name: ANA.name },
    token: overrides.token ?? ANA_TOKEN,
    title: overrides.title ?? "Change things",
    commands,
    draftContent: structuredClone(h.texera.state.content),
  };
}

export { collabRoomName, workflowTopic };

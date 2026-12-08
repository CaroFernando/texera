import type { FollowUp, FollowUpFrame, ServerFrame, SessionUser } from "@texera-v2/protocol";
import type { EventHub } from "../events/hub";
import { AccessError } from "../chat/access";
import { ServiceError, type ChatService } from "../chat/service";
import type { ProposalChatPort } from "../chat/system";
import type { FollowUpTurnStarter, ScheduleFollowUpInput } from "./port";
import { createMemoryFollowUpRepo, type FollowUpRepo } from "./repo";
import { createFollowUpService, type FollowUpService } from "./service";

export const WID = 42;
export const CHAT = "11111111-1111-4111-8111-111111111111";
export const PRIVATE_CHAT = "22222222-2222-4222-8222-222222222222";
export const MSG = "33333333-3333-4333-8333-333333333333";
export const TURN = "44444444-4444-4444-8444-444444444444";
export const ANA: SessionUser = { uid: 1, name: "Ana", email: "ana@example.com", role: "REGULAR" };
export const BEN: SessionUser = { uid: 2, name: "Ben", email: "ben@example.com", role: "REGULAR" };
export const ANA_TOKEN = "token-ana";
export const BEN_TOKEN = "token-ben";
/** Makes chatFor answer 403 for this token (no workflow access). */
export const NO_ACCESS_TOKEN = "token-none";

export interface FakeChat {
  wid: number;
  archived: boolean;
  visibility: "group" | "private";
  ownerUid: number | null;
}

export interface FollowUpHarness {
  repo: FollowUpRepo;
  service: FollowUpService;
  /** Frames published on the hub. */
  frames: FollowUpFrame[];
  /** Channel messages posted by postSystem. */
  posts: { chatId: string; text: string }[];
  /** Turn starts: the follow-up and the token it was started with. */
  starts: { followUp: FollowUp; token: string }[];
  /** Set to false to make the starter throw. */
  starterOk: { value: boolean };
  /** When set, the starter waits for this promise before it answers (to hold a follow-up mid-start). */
  starterGate: { value: Promise<void> | null };
  /** When set, repo.update waits for this promise first (to interleave another path between check and write). */
  updateGate: { value: Promise<void> | null };
  /** Set to false to make tokenValid answer false. */
  tokens: { valid: boolean };
  chats: Record<string, FakeChat>;
  /** Pending timers by handle: due delay in ms and the callback. */
  timers: Map<number, { ms: number; fn: () => void }>;
  /** Runs every armed timer's callback, then lets the async work settle. */
  runTimers(): Promise<void>;
  advance(ms: number): void;
  now: { value: Date };
}

const settle = () => new Promise<void>(resolve => setTimeout(resolve, 0));

/**
 * Follow-up service on the memory repo with fake chats, an injected clock and timers, a recording hub and starter.
 * Chats default to CHAT (group, wid 42) and PRIVATE_CHAT (private to Ana).
 */
export function followUpHarness(): FollowUpHarness {
  const repo = createMemoryFollowUpRepo();
  const frames: FollowUpFrame[] = [];
  const posts: { chatId: string; text: string }[] = [];
  const starts: { followUp: FollowUp; token: string }[] = [];
  const starterOk = { value: true };
  const starterGate: { value: Promise<void> | null } = { value: null };
  const tokens = { valid: true };
  const updateGate: { value: Promise<void> | null } = { value: null };
  const baseUpdate = repo.update.bind(repo);
  repo.update = async (id, patch) => {
    if (updateGate.value) await updateGate.value;
    return baseUpdate(id, patch);
  };
  const chats: Record<string, FakeChat> = {
    [CHAT]: { wid: WID, archived: false, visibility: "group", ownerUid: null },
    [PRIVATE_CHAT]: { wid: WID, archived: false, visibility: "private", ownerUid: ANA.uid },
  };
  const timers = new Map<number, { ms: number; fn: () => void }>();
  let nextHandle = 1;
  const now = { value: new Date("2026-12-01T10:00:00Z") };

  const hub = {
    publish(_topic: string, frame: ServerFrame) {
      frames.push(frame as unknown as FollowUpFrame);
    },
  } as unknown as Pick<EventHub, "publish">;

  const system: Pick<ProposalChatPort, "postSystem"> = {
    async postSystem(chatId, text) {
      posts.push({ chatId, text });
    },
  };

  const starter: FollowUpTurnStarter = {
    async runFollowUp(followUp, token) {
      starts.push({ followUp, token });
      if (starterGate.value) await starterGate.value;
      if (!starterOk.value) throw new Error("agent down");
      return TURN;
    },
  };

  const chat = {
    async chatFor(user: SessionUser, token: string, chatId: string) {
      if (token === NO_ACCESS_TOKEN) throw new AccessError(403, "No access");
      const c = chats[chatId];
      if (!c || (c.visibility === "private" && c.ownerUid !== user.uid)) {
        throw new ServiceError(404, "not_found", "Chat not found");
      }
      return { id: chatId, wid: c.wid, archived: c.archived, visibility: c.visibility };
    },
  } as unknown as Pick<ChatService, "chatFor">;

  const service = createFollowUpService({
    repo,
    hub,
    chat,
    chatArchived: async chatId => chats[chatId]?.archived ?? false,
    system,
    starter: () => starter,
    tokenValid: async () => tokens.valid,
    now: () => now.value,
    setTimer: (fn, ms) => {
      const handle = nextHandle++;
      timers.set(handle, { ms, fn });
      return handle;
    },
    clearTimer: handle => {
      timers.delete(handle as number);
    },
    logger: { error() {}, warn() {} },
  });

  return {
    repo,
    service,
    frames,
    posts,
    starts,
    starterOk,
    starterGate,
    updateGate,
    tokens,
    chats,
    timers,
    now,
    async runTimers() {
      for (const [handle, t] of [...timers.entries()]) {
        timers.delete(handle);
        t.fn();
      }
      await settle();
      await settle();
    },
    advance(ms) {
      now.value = new Date(now.value.getTime() + ms);
    },
  };
}

/** A valid schedule request from Ana in the group chat. */
export function scheduleInput(over: Partial<ScheduleFollowUpInput> = {}): ScheduleFollowUpInput {
  return {
    chatId: CHAT,
    wid: WID,
    threadRootId: null,
    messageId: MSG,
    sourceTurnId: TURN,
    note: "Check whether the nightly dataset arrived",
    seconds: 3600,
    requestedBy: { uid: ANA.uid, name: ANA.name },
    agent: { handle: "texera", name: "Texera" },
    token: ANA_TOKEN,
    ...over,
  };
}

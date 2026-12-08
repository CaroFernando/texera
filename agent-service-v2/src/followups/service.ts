import {
  chatTopic,
  FOLLOW_UP_MAX_SECONDS,
  FOLLOW_UP_MIN_SECONDS,
  FOLLOW_UP_NOTE_MAX,
  MAX_PENDING_FOLLOW_UPS,
  type FollowUp,
  type FollowUpFrame,
  type SessionUser,
} from "@texera-v2/protocol";
import type { Logger } from "pino";
import type { EventHub } from "../events/hub";
import { ServiceError, type ChatService } from "../chat/service";
import type { ProposalChatPort } from "../chat/system";
import { logger as defaultLogger } from "../logger";
import type { FollowUpPort, FollowUpTurnStarter, ScheduleFollowUpInput } from "./port";
import { FollowUpRefused } from "./port";
import type { FollowUpRepo } from "./repo";

export const EXPIRED_LOGIN_DETAIL = (name: string) =>
  `${name}'s login expired before Texera could check back. Ask again.`;
export const START_FAILED_DETAIL = "Texera couldn't start the follow-up.";
export const RESTART_DETAIL = "The service restarted before this follow-up was due. Ask again.";
export const ARCHIVED_DETAIL = "Cancelled: the chat was archived";

export interface FollowUpServiceDeps {
  repo: FollowUpRepo;
  hub: Pick<EventHub, "publish">;
  /** Chat access for the HTTP routes (list, cancel). */
  chat: Pick<ChatService, "chatFor">;
  /** Whether the chat is archived (schedule refuses archived chats). */
  chatArchived(chatId: string): Promise<boolean>;
  system: Pick<ProposalChatPort, "postSystem">;
  /** The agent runner; read when a follow-up fires, so it may be wired after the service is built. */
  starter: () => FollowUpTurnStarter | undefined;
  /** Whether the requester's login token is still valid (checked when the follow-up fires). */
  tokenValid(token: string): Promise<boolean>;
  now?: () => Date;
  /** Timers are injectable for tests. `handle` is whatever setTimer returned. */
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  logger?: Pick<Logger, "error" | "warn">;
}

export interface FollowUpService extends FollowUpPort {
  /** Runs one follow-up now (the timer calls this). Never throws. */
  fire(id: string): Promise<void>;
  /** The chat's pending follow-ups plus the 10 most recent finished ones. */
  list(user: SessionUser, token: string, chatId: string): Promise<FollowUp[]>;
  /** Cancels a pending follow-up. 404 unknown or not visible, 409 not pending. */
  cancel(user: SessionUser, token: string, id: string): Promise<FollowUp>;
  /** Cancels the pending follow-ups of an archived chat. Never throws; the promise resolves when done. */
  onChatArchived(chatId: string): Promise<void>;
  /** Marks every pending follow-up failed (the service restarted). Returns how many. */
  sweepOnStartup(): Promise<number>;
  /** Clears all timers and in-memory tokens. */
  dispose(): void;
}

interface Armed {
  token: string;
  timer: unknown;
}

const isPending = (f: FollowUp) => f.status === "pending";

export function createFollowUpService(deps: FollowUpServiceDeps): FollowUpService {
  const { repo, hub, system } = deps;
  const now = deps.now ?? (() => new Date());
  const log = deps.logger ?? defaultLogger;
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer ?? (handle => clearTimeout(handle as ReturnType<typeof setTimeout>));

  /** Pending follow-ups in memory: the requester's token and the timer. Never stored. */
  const armed = new Map<string, Armed>();
  /**
   * Ids being started (from the timer until fire ends) and ids being cancelled or archived (from the check until the
   * write ends). fire() skips and cancel() refuses an id in either set; the sets are checked and filled synchronously,
   * before any await, so two paths cannot both pass.
   */
  const firing = new Set<string>();
  const cancelling = new Set<string>();

  const publish = (f: FollowUp) => {
    const frame: FollowUpFrame = { type: "followup.updated", topic: chatTopic(f.chatId), followUp: f };
    hub.publish(chatTopic(f.chatId), frame);
  };
  const publishCreated = (f: FollowUp) =>
    hub.publish(chatTopic(f.chatId), {
      type: "followup.created",
      topic: chatTopic(f.chatId),
      followUp: f,
    } satisfies FollowUpFrame);

  /** Drops the timer and token of an id without firing it. */
  function disarm(id: string) {
    const a = armed.get(id);
    if (!a) return;
    clearTimer(a.timer);
    armed.delete(id);
  }

  /**
   * Writes a terminal status (only while the row is still pending), drops the in-memory state and publishes.
   * Resolves with null when the follow-up was already decided elsewhere: nothing is published then.
   */
  async function finish(
    id: string,
    patch: { status: "done" | "cancelled" | "failed"; detail?: string | null; turnId?: string | null },
  ): Promise<FollowUp | null> {
    disarm(id);
    const updated = await repo.update(id, patch);
    if (updated) publish(updated);
    return updated;
  }

  /** Marks a follow-up failed and tells the chat, unless another path already decided it. */
  async function fail(f: FollowUp, detail: string) {
    const updated = await finish(f.id, { status: "failed", detail });
    if (!updated) return;
    await system.postSystem(f.chatId, detail).catch(err => log.error({ err, id: f.id }, "could not post follow-up"));
  }

  async function run(id: string): Promise<void> {
    const row = await repo.get(id);
    if (!row || !isPending(row)) {
      disarm(id);
      return;
    }
    const entry = armed.get(id);
    armed.delete(id);
    clearTimer(entry?.timer);

    const valid = entry ? await deps.tokenValid(entry.token).catch(() => false) : false;
    if (!entry || !valid) {
      await fail(row, EXPIRED_LOGIN_DETAIL(row.requestedBy.name));
      return;
    }

    const starter = deps.starter();
    if (!starter) {
      log.error({ id }, "follow-up due but no turn starter is wired");
      await fail(row, START_FAILED_DETAIL);
      return;
    }
    let turnId: string;
    try {
      turnId = await starter.runFollowUp(row, entry.token);
    } catch (err) {
      log.error({ err, id }, "could not start the follow-up turn");
      await fail(row, START_FAILED_DETAIL);
      return;
    }
    await finish(id, { status: "done", turnId });
  }

  async function fire(id: string): Promise<void> {
    if (firing.has(id) || cancelling.has(id)) return;
    firing.add(id);
    try {
      await run(id);
    } catch (err) {
      log.error({ err, id }, "follow-up could not be processed");
    } finally {
      firing.delete(id);
    }
  }

  return {
    async schedule(input: ScheduleFollowUpInput): Promise<FollowUp> {
      const { seconds } = input;
      if (!Number.isInteger(seconds) || seconds < FOLLOW_UP_MIN_SECONDS || seconds > FOLLOW_UP_MAX_SECONDS) {
        throw new FollowUpRefused(
          `seconds must be a whole number from ${FOLLOW_UP_MIN_SECONDS} to ${FOLLOW_UP_MAX_SECONDS}`,
        );
      }
      const note = input.note.trim();
      if (note.length === 0) throw new FollowUpRefused("note must not be empty");
      if (note.length > FOLLOW_UP_NOTE_MAX) {
        throw new FollowUpRefused(`note must be at most ${FOLLOW_UP_NOTE_MAX} characters`);
      }
      if (await deps.chatArchived(input.chatId)) {
        throw new FollowUpRefused("This chat is archived, so no follow-up can be scheduled.");
      }
      if ((await repo.countPending(input.chatId)) >= MAX_PENDING_FOLLOW_UPS) {
        throw new FollowUpRefused(
          `This chat already has ${MAX_PENDING_FOLLOW_UPS} pending follow-ups. Wait for one to run before scheduling another.`,
        );
      }

      const createdAt = now();
      const dueAt = new Date(createdAt.getTime() + seconds * 1000);
      const followUp = await repo.insert({
        chatId: input.chatId,
        wid: input.wid,
        threadRootId: input.threadRootId,
        messageId: input.messageId,
        sourceTurnId: input.sourceTurnId,
        note,
        dueAt: dueAt.toISOString(),
        requestedBy: input.requestedBy,
        agent: input.agent,
        createdAt: createdAt.toISOString(),
      });

      const timer = setTimer(() => void fire(followUp.id), seconds * 1000);
      armed.set(followUp.id, { token: input.token, timer });
      publishCreated(followUp);
      return followUp;
    },

    fire,

    async list(user, token, chatId) {
      await deps.chat.chatFor(user, token, chatId);
      return repo.listForChat(chatId);
    },

    async cancel(user, token, id) {
      const row = await repo.get(id);
      if (!row) throw new ServiceError(404, "not_found", "Follow-up not found");
      await deps.chat.chatFor(user, token, row.chatId);
      // Read again after the access check: the follow-up may have started or finished meanwhile.
      const current = await repo.get(id);
      if (!current) throw new ServiceError(404, "not_found", "Follow-up not found");
      if (firing.has(id)) throw new ServiceError(409, "conflict", "Texera is already checking back");
      if (cancelling.has(id)) throw new ServiceError(409, "conflict", "This follow-up is already being cancelled");
      if (!isPending(current)) throw new ServiceError(409, "conflict", "This follow-up already finished");
      // Synchronous from the checks to the add: no other path can pass them for this id meanwhile.
      cancelling.add(id);
      try {
        const cancelled = await finish(id, { status: "cancelled", detail: `Cancelled by ${user.name || user.email}` });
        if (!cancelled) throw new ServiceError(409, "conflict", "This follow-up already finished");
        return cancelled;
      } finally {
        cancelling.delete(id);
      }
    },

    async onChatArchived(chatId) {
      try {
        const busy = [...firing, ...cancelling];
        const cancelled = await repo.cancelPendingForChat(chatId, ARCHIVED_DETAIL, busy);
        for (const f of cancelled) {
          disarm(f.id);
          publish(f);
        }
      } catch (err) {
        log.error({ err, chatId }, "could not cancel the follow-ups of an archived chat");
      }
    },

    /**
     * Must run at startup, before the service accepts schedules or fires timers: it fails every row still pending in
     * the database, which at that point can only belong to the previous process (its timers and tokens are gone).
     */
    async sweepOnStartup() {
      const pending = await repo.listPending();
      for (const f of pending) {
        try {
          await finish(f.id, { status: "failed", detail: RESTART_DETAIL });
        } catch (err) {
          log.error({ err, id: f.id }, "could not mark a follow-up failed on startup");
        }
      }
      return pending.length;
    },

    dispose() {
      for (const id of [...armed.keys()]) disarm(id);
    },
  };
}

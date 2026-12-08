import { describe, expect, it } from "vitest";
import {
  FOLLOW_UP_MAX_SECONDS,
  FOLLOW_UP_MIN_SECONDS,
  FOLLOW_UP_NOTE_MAX,
  MAX_PENDING_FOLLOW_UPS,
} from "@texera-v2/protocol";
import { FollowUpRefused } from "./port";
import { ServiceError } from "../chat/service";
import {
  ANA,
  ANA_TOKEN,
  BEN,
  BEN_TOKEN,
  CHAT,
  NO_ACCESS_TOKEN,
  PRIVATE_CHAT,
  TURN,
  followUpHarness,
  scheduleInput,
} from "./testkit";
import { ARCHIVED_DETAIL, EXPIRED_LOGIN_DETAIL, RESTART_DETAIL, START_FAILED_DETAIL } from "./service";

const refusal = (p: Promise<unknown>) => expect(p).rejects.toBeInstanceOf(FollowUpRefused);

describe("schedule", () => {
  it("stores a pending row, arms a timer for the delay, publishes followup.created and returns the DTO", async () => {
    const h = followUpHarness();
    const f = await h.service.schedule(scheduleInput({ seconds: 3600 }));

    expect(f).toMatchObject({
      chatId: CHAT,
      wid: 42,
      status: "pending",
      note: "Check whether the nightly dataset arrived",
      requestedBy: { uid: ANA.uid, name: ANA.name },
      agent: { handle: "texera", name: "Texera" },
      detail: null,
      turnId: null,
      dueAt: "2026-12-01T11:00:00.000Z",
    });
    expect(h.timers.size).toBe(1);
    expect([...h.timers.values()][0].ms).toBe(3600_000);
    expect(h.frames).toEqual([{ type: "followup.created", topic: `chat:${CHAT}`, followUp: f }]);
    expect(f).not.toHaveProperty("token");
  });

  it("trims the note", async () => {
    const h = followUpHarness();
    const f = await h.service.schedule(scheduleInput({ note: "  check later  " }));
    expect(f.note).toBe("check later");
  });

  it.each([
    ["below the minimum", FOLLOW_UP_MIN_SECONDS - 1],
    ["above the maximum", FOLLOW_UP_MAX_SECONDS + 1],
    ["fractional", 60.5],
    ["NaN", Number.NaN],
  ])("refuses seconds %s", async (_label, seconds) => {
    const h = followUpHarness();
    await refusal(h.service.schedule(scheduleInput({ seconds })));
    expect(await h.repo.listForChat(CHAT)).toEqual([]);
  });

  it("accepts the bounds exactly", async () => {
    const h = followUpHarness();
    await h.service.schedule(scheduleInput({ seconds: FOLLOW_UP_MIN_SECONDS }));
    await h.service.schedule(scheduleInput({ seconds: FOLLOW_UP_MAX_SECONDS }));
    expect(await h.repo.countPending(CHAT)).toBe(2);
  });

  it("refuses an empty or whitespace note and a note over the limit", async () => {
    const h = followUpHarness();
    await refusal(h.service.schedule(scheduleInput({ note: "   " })));
    await refusal(h.service.schedule(scheduleInput({ note: "x".repeat(FOLLOW_UP_NOTE_MAX + 1) })));
    await h.service.schedule(scheduleInput({ note: "x".repeat(FOLLOW_UP_NOTE_MAX) }));
    expect(await h.repo.countPending(CHAT)).toBe(1);
  });

  it("refuses an archived chat with a message for the model", async () => {
    const h = followUpHarness();
    h.chats[CHAT].archived = true;
    const err = await h.service.schedule(scheduleInput()).catch(e => e);
    expect(err).toBeInstanceOf(FollowUpRefused);
    expect(err.message).toMatch(/archived/);
  });

  it(`refuses the ${MAX_PENDING_FOLLOW_UPS + 1}th pending follow-up of a chat, but not after one finishes`, async () => {
    const h = followUpHarness();
    const first = await Promise.all(
      Array.from({ length: MAX_PENDING_FOLLOW_UPS }, () => h.service.schedule(scheduleInput())),
    );
    const err = await h.service.schedule(scheduleInput()).catch(e => e);
    expect(err).toBeInstanceOf(FollowUpRefused);
    expect(err.message).toContain(String(MAX_PENDING_FOLLOW_UPS));

    await h.service.cancel(ANA, ANA_TOKEN, first[0].id);
    await h.service.schedule(scheduleInput());
    expect(await h.repo.countPending(CHAT)).toBe(MAX_PENDING_FOLLOW_UPS);
  });
});

describe("fire", () => {
  it("starts the turn with the requester's token, marks the row done with the turn id and drops the token", async () => {
    const h = followUpHarness();
    const f = await h.service.schedule(scheduleInput());
    await h.runTimers();

    expect(h.starts).toHaveLength(1);
    expect(h.starts[0].token).toBe(ANA_TOKEN);
    expect(h.starts[0].followUp.id).toBe(f.id);
    const row = await h.repo.get(f.id);
    expect(row).toMatchObject({ status: "done", turnId: TURN });
    expect(h.frames.at(-1)).toMatchObject({ type: "followup.updated", followUp: { id: f.id, status: "done" } });

    // The token is gone: a second fire does nothing.
    await h.service.fire(f.id);
    expect(h.starts).toHaveLength(1);
  });

  it("fails with a system message and does not start the turn when the login expired", async () => {
    const h = followUpHarness();
    h.tokens.valid = false;
    const f = await h.service.schedule(scheduleInput());
    await h.runTimers();

    expect(h.starts).toHaveLength(0);
    const detail = EXPIRED_LOGIN_DETAIL("Ana");
    expect(await h.repo.get(f.id)).toMatchObject({ status: "failed", detail });
    expect(h.posts).toEqual([{ chatId: CHAT, text: detail }]);
    expect(h.frames.at(-1)).toMatchObject({ type: "followup.updated", followUp: { status: "failed", detail } });
  });

  it("fails when the starter throws", async () => {
    const h = followUpHarness();
    h.starterOk.value = false;
    const f = await h.service.schedule(scheduleInput());
    await h.runTimers();

    expect(await h.repo.get(f.id)).toMatchObject({ status: "failed", detail: START_FAILED_DETAIL, turnId: null });
    expect(h.posts).toEqual([{ chatId: CHAT, text: START_FAILED_DETAIL }]);
  });

  it("does nothing for a follow-up cancelled before it fires", async () => {
    const h = followUpHarness();
    const f = await h.service.schedule(scheduleInput());
    await h.service.cancel(ANA, ANA_TOKEN, f.id);
    await h.service.fire(f.id);
    expect(h.starts).toHaveLength(0);
    expect(await h.repo.get(f.id)).toMatchObject({ status: "cancelled" });
  });

  it("never throws, even for unknown ids", async () => {
    const h = followUpHarness();
    await expect(h.service.fire("99999999-9999-4999-8999-999999999999")).resolves.toBeUndefined();
  });
});

describe("cancel", () => {
  it("cancels a pending follow-up, records who did it, clears the timer and publishes", async () => {
    const h = followUpHarness();
    const f = await h.service.schedule(scheduleInput());
    const cancelled = await h.service.cancel(BEN, BEN_TOKEN, f.id);

    expect(cancelled).toMatchObject({ status: "cancelled", detail: `Cancelled by ${BEN.name}` });
    expect(h.timers.size).toBe(0);
    expect(h.frames.at(-1)).toMatchObject({ type: "followup.updated", followUp: { status: "cancelled" } });
  });

  it("a cancelled follow-up's timer never starts the turn", async () => {
    const h = followUpHarness();
    const f = await h.service.schedule(scheduleInput());
    await h.service.cancel(ANA, ANA_TOKEN, f.id);
    await h.runTimers();
    expect(h.starts).toHaveLength(0);
    expect(await h.repo.get(f.id)).toMatchObject({ status: "cancelled" });
  });

  it("answers 404 for an unknown id", async () => {
    const h = followUpHarness();
    const err = await h.service.cancel(ANA, ANA_TOKEN, "99999999-9999-4999-8999-999999999999").catch(e => e);
    expect(err).toBeInstanceOf(ServiceError);
    expect(err.status).toBe(404);
  });

  it("answers 404 when the chat is someone else's private chat", async () => {
    const h = followUpHarness();
    const f = await h.service.schedule(scheduleInput({ chatId: PRIVATE_CHAT }));
    const err = await h.service.cancel(BEN, BEN_TOKEN, f.id).catch(e => e);
    expect(err).toBeInstanceOf(ServiceError);
    expect(err.status).toBe(404);
    expect(await h.repo.get(f.id)).toMatchObject({ status: "pending" });
  });

  it("answers 403 when the user has no workflow access", async () => {
    const h = followUpHarness();
    const f = await h.service.schedule(scheduleInput());
    await expect(h.service.cancel(BEN, NO_ACCESS_TOKEN, f.id)).rejects.toMatchObject({ status: 403 });
  });

  it("answers 409 for a follow-up that is no longer pending", async () => {
    const h = followUpHarness();
    const f = await h.service.schedule(scheduleInput());
    await h.runTimers();
    const err = await h.service.cancel(ANA, ANA_TOKEN, f.id).catch(e => e);
    expect(err).toBeInstanceOf(ServiceError);
    expect(err.status).toBe(409);
  });
});

describe("list", () => {
  it("returns the chat's follow-ups after the chat access check", async () => {
    const h = followUpHarness();
    const f = await h.service.schedule(scheduleInput());
    expect(await h.service.list(ANA, ANA_TOKEN, CHAT)).toEqual([f]);
  });

  it("checks chat access first", async () => {
    const h = followUpHarness();
    await h.service.schedule(scheduleInput({ chatId: PRIVATE_CHAT }));
    await expect(h.service.list(BEN, BEN_TOKEN, PRIVATE_CHAT)).rejects.toMatchObject({ status: 404 });
  });
});

describe("onChatArchived", () => {
  it("cancels the pending follow-ups of that chat only, clears their timers and publishes each", async () => {
    const h = followUpHarness();
    const mine = await h.service.schedule(scheduleInput());
    const other = await h.service.schedule(scheduleInput({ chatId: PRIVATE_CHAT }));
    h.frames.length = 0;

    await h.service.onChatArchived(CHAT);

    expect(await h.repo.get(mine.id)).toMatchObject({ status: "cancelled", detail: ARCHIVED_DETAIL });
    expect(await h.repo.get(other.id)).toMatchObject({ status: "pending" });
    expect(h.frames.map(f => f.followUp.id)).toEqual([mine.id]);
    expect(h.timers.size).toBe(1);
  });

  it("never throws when the repo fails", async () => {
    const h = followUpHarness();
    h.repo.cancelPendingForChat = async () => {
      throw new Error("db down");
    };
    await expect(h.service.onChatArchived(CHAT)).resolves.toBeUndefined();
  });
});

describe("sweepOnStartup", () => {
  it("marks every pending follow-up failed and returns the count", async () => {
    const h = followUpHarness();
    const a = await h.service.schedule(scheduleInput());
    const b = await h.service.schedule(scheduleInput({ chatId: PRIVATE_CHAT }));
    await h.service.cancel(ANA, ANA_TOKEN, b.id);

    expect(await h.service.sweepOnStartup()).toBe(1);
    expect(await h.repo.get(a.id)).toMatchObject({ status: "failed", detail: RESTART_DETAIL });
    expect(await h.repo.get(b.id)).toMatchObject({ status: "cancelled" });
  });
});

describe("dispose", () => {
  it("clears every timer", async () => {
    const h = followUpHarness();
    await h.service.schedule(scheduleInput());
    await h.service.schedule(scheduleInput());
    h.service.dispose();
    expect(h.timers.size).toBe(0);
  });
});

const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

describe("races between fire, cancel and archive", () => {
  it("cancel wins when the timer fires during its write: no turn, no system message, cancelled stays", async () => {
    const h = followUpHarness();
    const f = await h.service.schedule(scheduleInput());
    let release!: () => void;
    h.updateGate.value = new Promise<void>(resolve => {
      release = resolve;
    });

    const cancelling = h.service.cancel(ANA, ANA_TOKEN, f.id);
    await flush();
    // The timer's callback arrives now, after cancel has passed its checks and is waiting on the write.
    await h.service.fire(f.id);
    expect(h.starts).toHaveLength(0);

    release();
    expect(await cancelling).toMatchObject({ status: "cancelled", detail: `Cancelled by ${ANA.name}` });
    expect(h.posts).toEqual([]);
    expect(await h.repo.get(f.id)).toMatchObject({ status: "cancelled" });
  });

  it("a finished turn does not overwrite a cancel that landed while it ran", async () => {
    const h = followUpHarness();
    let release!: () => void;
    h.starterGate.value = new Promise<void>(resolve => {
      release = resolve;
    });
    const f = await h.service.schedule(scheduleInput());
    const running = h.service.fire(f.id);
    await flush();
    // A cancel that bypasses the service's guard (for example an archive whose list was read before the start).
    await h.repo.cancelPendingForChat(CHAT, "Cancelled: the chat was archived");

    release();
    await running;
    expect(await h.repo.get(f.id)).toMatchObject({ status: "cancelled", detail: ARCHIVED_DETAIL, turnId: null });
    expect(h.frames.filter(fr => fr.followUp.status === "done")).toEqual([]);
  });

  it("a failure whose write lost the race posts no system message", async () => {
    const h = followUpHarness();
    const f = await h.service.schedule(scheduleInput());
    h.tokens.valid = false;
    let release!: () => void;
    h.updateGate.value = new Promise<void>(resolve => {
      release = resolve;
    });
    const running = h.service.fire(f.id);
    await flush();
    await h.repo.cancelPendingForChat(CHAT, "Cancelled by someone");
    release();
    await running;
    expect(h.posts).toEqual([]);
    expect(await h.repo.get(f.id)).toMatchObject({ status: "cancelled" });
  });
});

describe("a follow-up that is starting", () => {
  /** Holds the starter until `release()`; returns the release function. */
  function holdStarter(h: ReturnType<typeof followUpHarness>) {
    let release!: () => void;
    h.starterGate.value = new Promise<void>(resolve => {
      release = resolve;
    });
    return () => release();
  }

  it("cannot be cancelled: 409 while Texera is checking back", async () => {
    const h = followUpHarness();
    const release = holdStarter(h);
    const f = await h.service.schedule(scheduleInput());
    await h.runTimers();
    expect(h.starts).toHaveLength(1);

    const err = await h.service.cancel(ANA, ANA_TOKEN, f.id).catch(e => e);
    expect(err).toBeInstanceOf(ServiceError);
    expect(err.status).toBe(409);
    expect(err.message).toBe("Texera is already checking back");

    release();
    await h.runTimers();
    expect(await h.repo.get(f.id)).toMatchObject({ status: "done", turnId: TURN });
  });

  it("is left alone by a chat archive, which cancels the others", async () => {
    const h = followUpHarness();
    const release = holdStarter(h);
    const starting = await h.service.schedule(scheduleInput());
    const waiting = await h.service.schedule(scheduleInput({ seconds: 7200 }));
    const first = h.service.fire(starting.id);
    await flush();
    expect(h.starts).toHaveLength(1);

    await h.service.onChatArchived(CHAT);
    expect(await h.repo.get(starting.id)).toMatchObject({ status: "pending", detail: null });
    expect(await h.repo.get(waiting.id)).toMatchObject({ status: "cancelled", detail: ARCHIVED_DETAIL });

    release();
    await first;
    expect(await h.repo.get(starting.id)).toMatchObject({ status: "done", turnId: TURN });
  });

  it("a second fire while the first is running starts no second turn", async () => {
    const h = followUpHarness();
    const release = holdStarter(h);
    const f = await h.service.schedule(scheduleInput());
    const first = h.service.fire(f.id);
    await flush();
    await h.service.fire(f.id);
    expect(h.starts).toHaveLength(1);
    release();
    await first;
  });
});

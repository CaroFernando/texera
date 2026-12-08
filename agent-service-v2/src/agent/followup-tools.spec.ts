import { describe, expect, it } from "vitest";
import type { ToolSet } from "ai";
import type { FollowUp } from "@texera-v2/protocol";
import { FollowUpRefused, type FollowUpPort, type ScheduleFollowUpInput } from "../followups/port";
import { createFollowUpToolkit, humanizeSeconds, localIso } from "./followup-tools";

const options = { toolCallId: "call", messages: [] as never[], context: {} };

const NOW = new Date("2026-12-08T10:00:00Z");

function followUpFor(input: ScheduleFollowUpInput): FollowUp {
  return {
    id: "fu-1",
    chatId: input.chatId,
    wid: input.wid,
    threadRootId: input.threadRootId,
    messageId: input.messageId,
    note: input.note,
    dueAt: new Date(NOW.getTime() + input.seconds * 1000).toISOString(),
    status: "pending",
    requestedBy: input.requestedBy,
    agent: input.agent,
    detail: null,
    turnId: null,
    createdAt: NOW.toISOString(),
  };
}

function setup(behaviour: "ok" | "refuse" | "crash" = "ok") {
  const calls: ScheduleFollowUpInput[] = [];
  const scheduled: FollowUp[] = [];
  const port: FollowUpPort = {
    async schedule(input) {
      calls.push(input);
      if (behaviour === "refuse") throw new FollowUpRefused("You already have 5 follow-ups pending in this chat.");
      if (behaviour === "crash") throw new Error("database exploded: SELECT * FROM secrets");
      return followUpFor(input);
    },
  };
  const kit = createFollowUpToolkit({
    port,
    chatId: "chat-1",
    wid: 7,
    threadRootId: "root-1",
    messageId: "reply-1",
    sourceTurnId: "turn-1",
    requestedBy: { uid: 1, name: "alice" },
    agent: { handle: "texera", name: "Texera" },
    token: "tok",
    now: () => NOW,
    onScheduled: f => scheduled.push(f),
  });
  const schedule = (input: unknown) =>
    (kit.tools as ToolSet).scheduleFollowUp.execute!(input as never, options) as Promise<Record<string, unknown>>;
  return { kit, schedule, calls, scheduled };
}

describe("scheduleFollowUp tool", () => {
  it("schedules the follow-up with the turn's chat, thread, message and requester, and reports the local time", async () => {
    const s = setup();
    const out = await s.schedule({ seconds: 3600, note: "Check the nightly dataset" });

    expect(s.calls).toEqual([
      {
        chatId: "chat-1",
        wid: 7,
        threadRootId: "root-1",
        messageId: "reply-1",
        sourceTurnId: "turn-1",
        note: "Check the nightly dataset",
        seconds: 3600,
        requestedBy: { uid: 1, name: "alice" },
        agent: { handle: "texera", name: "Texera" },
        token: "tok",
      },
    ]);
    expect(out).toMatchObject({ ok: true, followUpId: "fu-1" });
    expect(String(out.message)).toBe(
      `Scheduled follow-up for ${localIso(new Date(NOW.getTime() + 3600_000))} (in 1 h). Tell the people in the chat when you will check back.`,
    );
    expect(out.step).toEqual({ label: "Scheduled a follow-up in 1 h" });
  });

  it("hands the scheduled follow-up to onScheduled exactly once", async () => {
    const s = setup();
    await s.schedule({ seconds: 90, note: "look again" });
    expect(s.scheduled.map(f => f.id)).toEqual(["fu-1"]);
  });

  it("a refusal from the module is the tool result, not a thrown error, and schedules nothing", async () => {
    const s = setup("refuse");
    const out = await s.schedule({ seconds: 60, note: "again" });
    expect(out).toEqual({ error: "You already have 5 follow-ups pending in this chat." });
    expect(s.scheduled).toEqual([]);
  });

  it("any other failure gives a generic message that never shows the raw error", async () => {
    const s = setup("crash");
    const out = await s.schedule({ seconds: 60, note: "again" });
    expect(out).toEqual({ error: "The follow-up could not be scheduled." });
    expect(JSON.stringify(out)).not.toContain("SELECT");
    expect(s.scheduled).toEqual([]);
  });

  it("rejects seconds below 30 and above 86400, and non-integer seconds, without calling the port", async () => {
    const s = setup();
    const tool = (s.kit.tools as ToolSet).scheduleFollowUp;
    const parse = (input: unknown) =>
      (tool.inputSchema as unknown as { safeParse(v: unknown): { success: boolean } }).safeParse(input);
    expect(parse({ seconds: 29, note: "x" }).success).toBe(false);
    expect(parse({ seconds: 86401, note: "x" }).success).toBe(false);
    expect(parse({ seconds: 1.5, note: "x" }).success).toBe(false);
    expect(parse({ seconds: 30, note: "x" }).success).toBe(true);
    expect(parse({ seconds: 86400, note: "x" }).success).toBe(true);
  });

  it("rejects an empty or over-long note", () => {
    const s = setup();
    const tool = (s.kit.tools as ToolSet).scheduleFollowUp;
    const parse = (input: unknown) =>
      (tool.inputSchema as unknown as { safeParse(v: unknown): { success: boolean } }).safeParse(input);
    expect(parse({ seconds: 60, note: "   " }).success).toBe(false);
    expect(parse({ seconds: 60, note: "x".repeat(501) }).success).toBe(false);
    expect(parse({ seconds: 60, note: "x".repeat(500) }).success).toBe(true);
  });

  it("describes its steps: a call label, and a failure label when the result is an error", () => {
    const s = setup();
    expect(s.kit.describeCall("scheduleFollowUp", {})).toEqual({ label: "Scheduling a follow-up" });
    expect(s.kit.describeResult("scheduleFollowUp", {}, { error: "nope" })).toEqual({
      label: "Could not schedule a follow-up",
    });
  });
});

describe("humanizeSeconds", () => {
  it("uses seconds, minutes, hours and hours with minutes", () => {
    expect(humanizeSeconds(45)).toBe("45 s");
    expect(humanizeSeconds(30 * 60)).toBe("30 min");
    expect(humanizeSeconds(3600)).toBe("1 h");
    expect(humanizeSeconds(2 * 3600 + 30 * 60)).toBe("2 h 30 min");
  });
});

describe("localIso", () => {
  it("writes the instant with the local offset", () => {
    const iso = localIso(new Date(2026, 11, 8, 15, 30, 5));
    expect(iso).toMatch(/^2026-12-08T15:30:05[+-]\d{2}:\d{2}$/);
  });
});

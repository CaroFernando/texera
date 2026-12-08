import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GROUP_ORIGIN, workflowTopic, type AgentDraft, type ServerFrame } from "@texera-v2/protocol";
import { createEventHub, type HubClient } from "../events/hub";
import { createDraftBoard } from "./draft-board";

const WID = 42;
const T1 = "22222222-2222-4222-8222-222222222222";
const T2 = "33333333-3333-4333-8333-333333333333";

function draftFor(turnId: string, text: string, wid = WID, updatedAt = "2026-12-07T10:00:00.000Z"): AgentDraft {
  return {
    wid,
    turnId,
    chatId: "11111111-1111-4111-8111-111111111111",
    agent: { handle: "texera", name: "Texera" },
    requestedBy: { uid: 1, name: "Ana" },
    origin: GROUP_ORIGIN,
    commands: [{ id: text, rationale: text, op: "annotate", operatorId: "a", text }],
    updatedAt,
  };
}

function setup(throttleMs = 300) {
  const hub = createEventHub();
  const frames: ServerFrame[] = [];
  const sink: HubClient = { send: f => frames.push(f) };
  hub.subscribe(workflowTopic(WID), sink);
  hub.subscribe(workflowTopic(7), sink);
  const board = createDraftBoard({ hub, throttleMs });
  return { board, frames, hub };
}

const updatedFrames = (frames: ServerFrame[]) =>
  frames.filter((f): f is Extract<ServerFrame, { type: "draft.updated" }> => f.type === "draft.updated");
const textsSent = (frames: ServerFrame[]) =>
  updatedFrames(frames).map(f => (f.draft.commands[0] as { text: string }).text);

describe("draft board: throttled publishing", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-07T10:00:00.000Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("publishes the first update of a turn immediately on the workflow topic", () => {
    const { board, frames } = setup();
    board.update(draftFor(T1, "first"));
    expect(frames).toEqual([
      {
        type: "draft.updated",
        topic: workflowTopic(WID),
        draft: { ...draftFor(T1, "first"), startedAt: draftFor(T1, "first").updatedAt },
      },
    ]);
  });

  it("coalesces updates inside the window into one frame carrying the latest draft", () => {
    const { board, frames } = setup(300);
    board.update(draftFor(T1, "a"));
    board.update(draftFor(T1, "b"));
    board.update(draftFor(T1, "c"));
    expect(textsSent(frames)).toEqual(["a"]);
    vi.advanceTimersByTime(299);
    expect(textsSent(frames)).toEqual(["a"]);
    vi.advanceTimersByTime(1);
    expect(textsSent(frames)).toEqual(["a", "c"]);
    vi.advanceTimersByTime(10_000);
    expect(textsSent(frames)).toEqual(["a", "c"]);
  });

  it("the latest draft is always the one sent, even when it was the only one in the window", () => {
    const { board, frames } = setup(300);
    board.update(draftFor(T1, "a"));
    vi.advanceTimersByTime(100);
    board.update(draftFor(T1, "latest"));
    vi.advanceTimersByTime(300);
    expect(textsSent(frames)).toEqual(["a", "latest"]);
  });

  it("an update after the window publishes at once again", () => {
    const { board, frames } = setup(300);
    board.update(draftFor(T1, "a"));
    vi.advanceTimersByTime(500);
    board.update(draftFor(T1, "b"));
    expect(textsSent(frames)).toEqual(["a", "b"]);
  });

  it("separate turns throttle independently", () => {
    const { board, frames } = setup(300);
    board.update(draftFor(T1, "t1-a"));
    board.update(draftFor(T2, "t2-a"));
    board.update(draftFor(T1, "t1-b"));
    board.update(draftFor(T2, "t2-b"));
    expect(textsSent(frames)).toEqual(["t1-a", "t2-a"]);
    vi.advanceTimersByTime(300);
    expect(textsSent(frames)).toEqual(["t1-a", "t2-a", "t1-b", "t2-b"]);
  });

  it("clear cancels a pending throttled publish and publishes draft.cleared", () => {
    const { board, frames } = setup(300);
    board.update(draftFor(T1, "a"));
    board.update(draftFor(T1, "pending"));
    board.clear(WID, T1);
    vi.advanceTimersByTime(1000);
    expect(textsSent(frames)).toEqual(["a"]);
    expect(frames.at(-1)).toEqual({ type: "draft.cleared", topic: workflowTopic(WID), wid: WID, turnId: T1 });
    expect(board.list(WID)).toEqual([]);
  });

  it("clear of an unknown turn publishes nothing and is idempotent", () => {
    const { board, frames } = setup();
    board.clear(WID, T1);
    expect(frames).toEqual([]);
    board.update(draftFor(T2, "a"));
    board.clear(WID, T2);
    board.clear(WID, T2);
    expect(frames.filter(f => f.type === "draft.cleared")).toHaveLength(1);
  });
});

describe("draft board: state", () => {
  it("update is visible to list at once, before any frame is sent", () => {
    vi.useFakeTimers();
    const { board, frames } = setup(300);
    board.update(draftFor(T1, "a"));
    board.update(draftFor(T1, "b"));
    expect(board.list(WID).map(d => (d.commands[0] as { text: string }).text)).toEqual(["b"]);
    expect(textsSent(frames)).toEqual(["a"]);
    vi.useRealTimers();
  });

  it("list returns the drafts of one workflow, sorted by updatedAt ascending", () => {
    const { board } = setup();
    board.update(draftFor(T1, "late", WID, "2026-12-07T10:00:09.000Z"));
    board.update(draftFor(T2, "early", WID, "2026-12-07T10:00:01.000Z"));
    board.update(draftFor(T1, "other-wid", 7, "2026-12-07T10:00:00.000Z"));
    expect(board.list(WID).map(d => d.turnId)).toEqual([T2, T1]);
    expect(board.list(7).map(d => d.turnId)).toEqual([T1]);
    expect(board.list(99)).toEqual([]);
  });

  it("list returns copies that callers cannot use to change the board", () => {
    const { board } = setup();
    board.update(draftFor(T1, "a"));
    const [copy] = board.list(WID);
    copy.commands.length = 0;
    copy.updatedAt = "changed";
    expect(board.list(WID)[0].commands).toHaveLength(1);
    expect(board.list(WID)[0].updatedAt).toBe("2026-12-07T10:00:00.000Z");
  });

  it("a stored draft is a copy: later changes to the input do not leak in", () => {
    const { board } = setup();
    const input = draftFor(T1, "a");
    board.update(input);
    input.commands.length = 0;
    expect(board.list(WID)[0].commands).toHaveLength(1);
  });
});

describe("draft board: robustness (review round 1)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("an update after clear is ignored: a finished turn's draft never comes back", () => {
    const { board, frames } = setup();
    board.update(draftFor(T1, "a"));
    board.clear(WID, T1);
    const before = frames.length;
    board.update(draftFor(T1, "late"));
    vi.advanceTimersByTime(1000);
    expect(board.list(WID)).toEqual([]);
    expect(frames.length).toBe(before);
  });

  it("a publish that throws (also from the throttle timer) is reported, never thrown", () => {
    const errors: unknown[] = [];
    const board = createDraftBoard({
      hub: {
        publish: () => {
          throw new Error("hub down");
        },
      },
      throttleMs: 300,
      onError: e => errors.push(e),
    });
    expect(() => board.update(draftFor(T1, "a"))).not.toThrow();
    board.update(draftFor(T1, "b"));
    expect(() => vi.advanceTimersByTime(400)).not.toThrow();
    expect(() => board.clear(WID, T1)).not.toThrow();
    expect(errors).toHaveLength(3);
  });

  it("startedAt is the first update's time and orders the list", () => {
    const { board } = setup();
    board.update(draftFor(T1, "a", WID, "2026-12-07T10:00:00.000Z"));
    board.update(draftFor(T2, "b", WID, "2026-12-07T10:00:01.000Z"));
    board.update(draftFor(T1, "a2", WID, "2026-12-07T10:00:05.000Z"));
    const list = board.list(WID);
    expect(list.map(d => d.turnId)).toEqual([T1, T2]);
    expect(list[0].startedAt).toBe("2026-12-07T10:00:00.000Z");
    expect(list[0].updatedAt).toBe("2026-12-07T10:00:05.000Z");
  });
});

import { describe, expect, it } from "vitest";
import { DEFAULT_AUTONOMY, type AgentDraft, type Proposal, type WorkflowAgentState } from "@texera-v2/protocol";
import { renderHook, act } from "@testing-library/react";
import {
  followAgentKey,
  hideSuggestionsKey,
  originLabel,
  toCanvasSuggestions,
  useFollowAgent,
  useHideSuggestions,
} from "./suggestions";

const proposal = (over: Partial<Proposal>): Proposal => ({
  id: "p1",
  wid: 1,
  chatId: "c1",
  messageId: "m1",
  turnId: "t1",
  agent: { handle: "texera", name: "Texera" },
  requestedBy: { uid: 2, name: "ana" },
  title: "x",
  commands: [],
  baseRevisions: {},
  status: "pending",
  mode: "propose",
  conflicts: [],
  decidedBy: null,
  decidedAt: null,
  createdAt: "2026-12-08T10:00:00.000Z",
  number: 1,
  origin: { chatVisibility: "group", ownerName: null },
  ...over,
});

const draft = (over: Partial<AgentDraft>): AgentDraft => ({
  wid: 1,
  turnId: "t2",
  chatId: "c1",
  agent: { handle: "texera", name: "Texera" },
  requestedBy: { uid: 2, name: "ana" },
  origin: { chatVisibility: "group", ownerName: null },
  commands: [{ id: "k", op: "removeOperator", operatorId: "op", rationale: "r" } as AgentDraft["commands"][number]],
  updatedAt: "2026-12-08T10:01:00.000Z",
  ...over,
});

const state = (proposals: Proposal[], drafts: AgentDraft[]): WorkflowAgentState => ({
  proposals,
  drafts,
  locks: [],
  annotations: [],
  settings: DEFAULT_AUTONOMY,
  canWrite: true,
});

describe("toCanvasSuggestions", () => {
  it("returns pending proposals and drafts, skipping decided proposals", () => {
    const out = toCanvasSuggestions(
      state([proposal({}), proposal({ id: "p2", status: "accepted", turnId: "tx" })], [draft({})]),
      "ana",
    );
    expect(out.map(s => [s.id, s.kind, s.number])).toEqual([
      ["p1", "proposal", 1],
      ["t2", "draft", null],
    ]);
  });

  it("drops a draft whose proposal already arrived and empty drafts", () => {
    const out = toCanvasSuggestions(
      state([proposal({ turnId: "t2" })], [draft({}), draft({ turnId: "t3", commands: [] })]),
      null,
    );
    expect(out.map(s => s.id)).toEqual(["p1"]);
  });

  it("drops a draft whose turn already has a decided (auto-applied) proposal", () => {
    const out = toCanvasSuggestions(
      state([proposal({ status: "accepted", turnId: "t2", mode: "auto" })], [draft({})]),
      null,
    );
    expect(out).toEqual([]);
  });

  it("orders drafts by their first-seen time, not the latest frame", () => {
    const out = toCanvasSuggestions(
      state([], [draft({ startedAt: "2026-12-08T09:00:00.000Z", updatedAt: "2026-12-08T11:00:00.000Z" })]),
      null,
    );
    expect(out[0].createdAt).toBe("2026-12-08T09:00:00.000Z");
  });

  it("labels private origins", () => {
    const priv = { chatVisibility: "private" as const, ownerName: "ana" };
    expect(originLabel(priv, "ana")).toBe("from your private chat");
    expect(originLabel(priv, "ben")).toBe("from ana's private chat");
    expect(originLabel({ chatVisibility: "group", ownerName: null }, "ana")).toBeNull();
    expect(toCanvasSuggestions(state([proposal({ origin: priv })], []), "ben")[0].originLabel).toBe(
      "from ana's private chat",
    );
  });

  it("uses the owner's uid when known, so equal display names don't mix up", () => {
    const priv = { chatVisibility: "private" as const, ownerName: "ana", ownerUid: 38 };
    expect(originLabel(priv, "ana", 38)).toBe("from your private chat");
    expect(originLabel(priv, "ana", 99)).toBe("from ana's private chat");
  });

  it("is empty without state", () => {
    expect(toCanvasSuggestions(undefined, "ana")).toEqual([]);
  });

  it("keys the hide preference per user and workflow", () => {
    expect(hideSuggestionsKey(3, 33)).toBe("tx2.hideSuggestions.3.33");
  });
});

describe("persisted toggles", () => {
  it("Follow Texera is off by default and persists per user and workflow", () => {
    localStorage.clear();
    expect(followAgentKey(1, 33)).toBe("tx2.followAgent.1.33");
    const { result, rerender } = renderHook(({ uid, wid }) => useFollowAgent(uid, wid), {
      initialProps: { uid: 1, wid: 33 },
    });
    expect(result.current[0]).toBe(false);
    act(() => result.current[1](true));
    expect(result.current[0]).toBe(true);
    expect(localStorage.getItem("tx2.followAgent.1.33")).toBe("1");
    rerender({ uid: 1, wid: 34 });
    expect(result.current[0]).toBe(false);
    rerender({ uid: 1, wid: 33 });
    expect(result.current[0]).toBe(true);
    act(() => result.current[1](false));
    expect(localStorage.getItem("tx2.followAgent.1.33")).toBeNull();
  });

  it("hide suggestions keeps its own key", () => {
    localStorage.clear();
    const { result } = renderHook(() => useHideSuggestions(2, 33));
    act(() => result.current[1](true));
    expect(localStorage.getItem("tx2.hideSuggestions.2.33")).toBe("1");
    expect(localStorage.getItem("tx2.followAgent.2.33")).toBeNull();
  });
});

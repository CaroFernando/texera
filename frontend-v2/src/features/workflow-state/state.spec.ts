import { QueryClient } from "@tanstack/react-query";
import type { WorkflowAgentState } from "@texera-v2/protocol";
import { describe, expect, it } from "vitest";
import {
  activeAnnotations,
  activeDrafts,
  agentStateKey,
  applyWorkflowFrame,
  isWorkflowFrame,
  locksByOperator,
  pendingProposals,
  proposalById,
  putAnnotation,
  putDraft,
  putProposal,
  removeDraft,
} from "./state";
import { makeAnnotation, makeDraft, makeLock, makeProposal, makeState } from "./test-fixtures";

function seeded(state: WorkflowAgentState = makeState()): QueryClient {
  const qc = new QueryClient();
  qc.setQueryData(agentStateKey(7), state);
  return qc;
}

const cached = (qc: QueryClient) => qc.getQueryData<WorkflowAgentState>(agentStateKey(7))!;

describe("isWorkflowFrame", () => {
  it("recognises the workflow frame families, live drafts included", () => {
    expect(isWorkflowFrame({ type: "draft.updated", topic: "workflow:7", draft: makeDraft({ turnId: "t1" }) })).toBe(
      true,
    );
    expect(isWorkflowFrame({ type: "draft.cleared", topic: "workflow:7", wid: 7, turnId: "t1" })).toBe(true);
  });

  it("recognises the five workflow frame families", () => {
    expect(
      isWorkflowFrame({ type: "proposal.created", topic: "workflow:7", proposal: makeProposal({ id: "p" }) }),
    ).toBe(true);
    expect(
      isWorkflowFrame({ type: "settings.updated", topic: "workflow:7", wid: 7, settings: makeState().settings }),
    ).toBe(true);
    expect(isWorkflowFrame({ type: "message.created", topic: "chat:c1", message: {} as never })).toBe(false);
    expect(isWorkflowFrame({ type: "pong" })).toBe(false);
  });
});

describe("state updates", () => {
  it("putProposal inserts newest first and replaces by id", () => {
    const older = makeProposal({ id: "p1", createdAt: "2026-01-01T00:00:00.000Z", number: 1 });
    const newer = makeProposal({ id: "p2", createdAt: "2026-01-02T00:00:00.000Z", number: 2 });
    let state = putProposal(putProposal(makeState(), older), newer);
    expect(state.proposals.map(p => p.id)).toEqual(["p2", "p1"]);

    state = putProposal(state, { ...older, status: "accepted" });
    expect(state.proposals.map(p => p.id)).toEqual(["p2", "p1"]);
    expect(proposalById(state, "p1")?.status).toBe("accepted");
  });

  it("putAnnotation adds, replaces in place, and removes resolved annotations", () => {
    const a = makeAnnotation({ id: "n1" });
    const b = makeAnnotation({ id: "n2", operatorId: "op2" });
    let state = putAnnotation(putAnnotation(makeState(), a), b);
    expect(state.annotations.map(x => x.id)).toEqual(["n1", "n2"]);

    state = putAnnotation(state, { ...a, text: "edited" });
    expect(state.annotations.map(x => [x.id, x.text])).toEqual([
      ["n1", "edited"],
      ["n2", "a note"],
    ]);

    state = putAnnotation(state, { ...a, status: "resolved" });
    expect(state.annotations.map(x => x.id)).toEqual(["n2"]);
  });
});

describe("applyWorkflowFrame", () => {
  it("adds and updates proposals", () => {
    const qc = seeded();
    applyWorkflowFrame(qc, { type: "proposal.created", topic: "workflow:7", proposal: makeProposal({ id: "p1" }) });
    expect(cached(qc).proposals.map(p => p.id)).toEqual(["p1"]);

    applyWorkflowFrame(qc, {
      type: "proposal.updated",
      topic: "workflow:7",
      proposal: makeProposal({ id: "p1", status: "stale" }),
    });
    expect(cached(qc).proposals[0]?.status).toBe("stale");
  });

  it("acquires and releases locks", () => {
    const qc = seeded();
    applyWorkflowFrame(qc, { type: "lock.acquired", topic: "workflow:7", lock: makeLock({ operatorId: "op1" }) });
    applyWorkflowFrame(qc, { type: "lock.acquired", topic: "workflow:7", lock: makeLock({ operatorId: "op2" }) });
    expect(cached(qc).locks.map(l => l.operatorId)).toEqual(["op1", "op2"]);

    applyWorkflowFrame(qc, { type: "lock.released", topic: "workflow:7", wid: 7, operatorId: "op1" });
    expect(cached(qc).locks.map(l => l.operatorId)).toEqual(["op2"]);
  });

  it("upserts annotations and removes resolved ones", () => {
    const qc = seeded();
    applyWorkflowFrame(qc, {
      type: "annotation.created",
      topic: "workflow:7",
      annotation: makeAnnotation({ id: "n1" }),
    });
    applyWorkflowFrame(qc, {
      type: "annotation.updated",
      topic: "workflow:7",
      annotation: makeAnnotation({ id: "n1", text: "changed" }),
    });
    expect(cached(qc).annotations.map(a => a.text)).toEqual(["changed"]);

    applyWorkflowFrame(qc, {
      type: "annotation.updated",
      topic: "workflow:7",
      annotation: makeAnnotation({ id: "n1", status: "resolved" }),
    });
    expect(cached(qc).annotations).toEqual([]);
  });

  it("replaces the settings", () => {
    const qc = seeded();
    const settings = { ...makeState().settings, edit: "auto" as const };
    applyWorkflowFrame(qc, { type: "settings.updated", topic: "workflow:7", wid: 7, settings });
    expect(cached(qc).settings.edit).toBe("auto");
  });

  it("leaves a workflow whose state is not cached alone", () => {
    const qc = new QueryClient();
    applyWorkflowFrame(qc, {
      type: "proposal.created",
      topic: "workflow:9",
      proposal: makeProposal({ id: "p1", wid: 9 }),
    });
    expect(qc.getQueryData(agentStateKey(9))).toBeUndefined();
  });
});

describe("selectors", () => {
  const turnLock = makeLock({ operatorId: "op1", holder: { kind: "turn", id: "t9", agentName: "Texera" } });
  const proposalLock = makeLock({ operatorId: "op2", holder: { kind: "proposal", id: "p3", agentName: "Texera" } });
  const state = makeState({
    proposals: [
      makeProposal({ id: "p3", number: 3, status: "pending" }),
      makeProposal({ id: "p2", number: 2, status: "accepted" }),
    ],
    locks: [turnLock, proposalLock],
    annotations: [makeAnnotation({ id: "n1", status: "active" }), makeAnnotation({ id: "n2", status: "draft" })],
  });

  it("finds a proposal by id and lists the pending ones", () => {
    expect(proposalById(state, "p2")?.status).toBe("accepted");
    expect(proposalById(state, "missing")).toBeUndefined();
    expect(pendingProposals(state).map(p => p.id)).toEqual(["p3"]);
  });

  it("labels each lock by its holder", () => {
    expect(locksByOperator(state)).toEqual({
      op1: { holderLabel: "working on a reply" },
      op2: { holderLabel: "proposal #3" },
    });
  });

  it("labels a proposal lock whose proposal is not in the state generically", () => {
    const orphan = makeState({
      locks: [makeLock({ operatorId: "op5", holder: { kind: "proposal", id: "gone", agentName: "Texera" } })],
    });
    expect(locksByOperator(orphan)).toEqual({ op5: { holderLabel: "a proposal" } });
  });

  it("returns only active annotations", () => {
    expect(activeAnnotations(state).map(a => a.id)).toEqual(["n1"]);
  });

  it("putProposal is pure", () => {
    const before = makeState();
    putProposal(before, makeProposal({ id: "x" }));
    expect(before.proposals).toEqual([]);
  });
});

describe("live drafts", () => {
  it("putDraft inserts a draft and replaces the draft of the same turn", () => {
    let state = putDraft(makeState(), makeDraft({ turnId: "t1", updatedAt: "2026-01-01T00:00:01.000Z" }));
    state = putDraft(state, makeDraft({ turnId: "t2", updatedAt: "2026-01-01T00:00:02.000Z" }));
    state = putDraft(state, makeDraft({ turnId: "t1", updatedAt: "2026-01-01T00:00:03.000Z" }));
    expect(state.drafts.map(d => d.turnId)).toEqual(["t1", "t2"]);
    expect(state.drafts[0]?.updatedAt).toBe("2026-01-01T00:00:03.000Z");
  });

  it("removeDraft removes the draft of a turn and leaves the others", () => {
    const state = makeState({ drafts: [makeDraft({ turnId: "t1" }), makeDraft({ turnId: "t2" })] });
    expect(removeDraft(state, "t1").drafts.map(d => d.turnId)).toEqual(["t2"]);
    expect(removeDraft(state, "unknown").drafts).toHaveLength(2);
  });

  it("activeDrafts lists the drafts oldest first without changing the state", () => {
    const state = makeState({
      drafts: [
        makeDraft({ turnId: "new", updatedAt: "2026-01-01T00:00:05.000Z" }),
        makeDraft({ turnId: "old", updatedAt: "2026-01-01T00:00:01.000Z" }),
      ],
    });
    expect(activeDrafts(state).map(d => d.turnId)).toEqual(["old", "new"]);
    expect(state.drafts.map(d => d.turnId)).toEqual(["new", "old"]);
    expect(activeDrafts(makeState())).toEqual([]);
  });

  it("draft.updated upserts the draft of its turn into the cached state", () => {
    const qc = seeded();
    applyWorkflowFrame(qc, { type: "draft.updated", topic: "workflow:7", draft: makeDraft({ turnId: "t1" }) });
    expect(cached(qc).drafts.map(d => d.turnId)).toEqual(["t1"]);

    applyWorkflowFrame(qc, {
      type: "draft.updated",
      topic: "workflow:7",
      draft: makeDraft({ turnId: "t1", updatedAt: "2026-01-01T00:00:09.000Z" }),
    });
    expect(cached(qc).drafts).toHaveLength(1);
    expect(cached(qc).drafts[0]?.updatedAt).toBe("2026-01-01T00:00:09.000Z");
  });

  it("draft.cleared removes the draft of its turn", () => {
    const qc = seeded(makeState({ drafts: [makeDraft({ turnId: "t1" }), makeDraft({ turnId: "t2" })] }));
    applyWorkflowFrame(qc, { type: "draft.cleared", topic: "workflow:7", wid: 7, turnId: "t1" });
    expect(cached(qc).drafts.map(d => d.turnId)).toEqual(["t2"]);
  });

  it("proposal.created drops the draft of the same turn", () => {
    const qc = seeded(makeState({ drafts: [makeDraft({ turnId: "t1" }), makeDraft({ turnId: "t2" })] }));
    applyWorkflowFrame(qc, {
      type: "proposal.created",
      topic: "workflow:7",
      proposal: makeProposal({ id: "p1", turnId: "t1" }),
    });
    expect(cached(qc).proposals.map(p => p.id)).toEqual(["p1"]);
    expect(cached(qc).drafts.map(d => d.turnId)).toEqual(["t2"]);
  });

  it("proposal.updated keeps drafts", () => {
    const qc = seeded(makeState({ drafts: [makeDraft({ turnId: "t1" })] }));
    applyWorkflowFrame(qc, {
      type: "proposal.updated",
      topic: "workflow:7",
      proposal: makeProposal({ id: "p1", turnId: "t1" }),
    });
    expect(cached(qc).drafts.map(d => d.turnId)).toEqual(["t1"]);
  });

  it("ignores draft frames for a workflow whose state is not cached, and for other workflows", () => {
    const qc = seeded();
    applyWorkflowFrame(qc, { type: "draft.updated", topic: "workflow:8", draft: makeDraft({ turnId: "t1", wid: 8 }) });
    expect(cached(qc).drafts).toEqual([]);

    const empty = new QueryClient();
    applyWorkflowFrame(empty, { type: "draft.updated", topic: "workflow:7", draft: makeDraft({ turnId: "t1" }) });
    expect(empty.getQueryData(agentStateKey(7))).toBeUndefined();

    applyWorkflowFrame(qc, { type: "draft.cleared", topic: "workflow:8", wid: 8, turnId: "t1" });
    expect(cached(qc).drafts).toEqual([]);
  });
});

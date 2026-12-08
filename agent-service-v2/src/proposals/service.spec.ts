import {
  DEFAULT_AUTONOMY,
  GROUP_ORIGIN,
  LOCK_TTL_SECONDS,
  type ProposalOrigin,
  type SessionUser,
} from "@texera-v2/protocol";
import { describe, expect, it } from "vitest";
import { operator } from "../collab/fixtures";
import { layoutAddedOperators } from "@texera-v2/protocol";
import { createProposalService, ProposalError } from "./service";
import { createEventHub } from "../events/hub";
import { createMemoryChangeStore } from "../ledger/store";
import { TURN_LOCK_TTL_SECONDS } from "./service";
import {
  AGENT,
  ANA,
  ANA_TOKEN,
  annotateOp,
  addOp,
  BEN,
  BEN_TOKEN,
  CHAT_ID,
  draftOf,
  harness,
  removeOp,
  setProps,
  TURN_ID,
  WID,
} from "./testkit";

const CY: SessionUser = { uid: 3, name: "Cy", email: "cy@example.com", role: "REGULAR" };
const CY_TOKEN = "token-cy";

async function expectError(promise: Promise<unknown>, status: number): Promise<ProposalError> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(ProposalError);
    expect((err as ProposalError).status).toBe(status);
    return err as ProposalError;
  }
  throw new Error(`expected a ${status} error`);
}

describe("proposal service: drafts", () => {
  it("annotate-only drafts go live at once as accepted annotations, without touching the workflow", async () => {
    const h = harness();
    const p = await h.service.createFromDraft(draftOf(h, [annotateOp("a", "a hint")]));
    expect(p.status).toBe("accepted");
    expect(p.mode).toBe("auto");
    expect(h.writer.calls).toHaveLength(0);
    const state = await h.service.state(ANA, ANA_TOKEN, WID);
    expect(state.annotations).toEqual([
      expect.objectContaining({ operatorId: "a", kind: "note", text: "a hint", status: "active", proposalId: p.id }),
    ]);
  });

  it("propose: pending proposal, turn locks move to it, draft annotations, chat attachment and frames", async () => {
    const h = harness();
    const turnLock = await h.service.acquireTurnLocks(WID, ["a"], { turnId: TURN_ID, agentName: "Texera" });
    expect(turnLock).toEqual({ ok: true });

    const p = await h.service.createFromDraft(draftOf(h, [setProps("a", { x: 1 }, "raise x")]));
    expect(p).toMatchObject({ status: "pending", mode: "propose", number: 1, title: "Change things" });
    expect(h.writer.calls).toHaveLength(0);
    expect(h.attached).toEqual([{ messageId: expect.any(String), proposalId: p.id }]);

    const state = await h.service.state(ANA, ANA_TOKEN, WID);
    expect(state.locks).toEqual([
      expect.objectContaining({ operatorId: "a", holder: expect.objectContaining({ kind: "proposal", id: p.id }) }),
    ]);
    expect(state.annotations).toEqual([
      expect.objectContaining({ operatorId: "a", kind: "explanation", text: "raise x", status: "draft" }),
    ]);
    expect(h.frames.map(f => f.type)).toEqual(
      expect.arrayContaining(["lock.acquired", "proposal.created", "annotation.created"]),
    );
  });

  it("a newer pending proposal of the same agent supersedes older ones touching the same entities", async () => {
    const h = harness();
    const first = await h.service.createFromDraft(draftOf(h, [setProps("a", { x: 1 })]));
    const second = await h.service.createFromDraft(draftOf(h, [setProps("a", { x: 2 })]));
    const after = await h.repo.getProposal(first.id);
    expect(after?.status).toBe("superseded");
    expect(second.status).toBe("pending");
    const state = await h.service.state(ANA, ANA_TOKEN, WID);
    expect(state.proposals.map(p => [p.number, p.status])).toEqual([
      [2, "pending"],
      [1, "superseded"],
    ]);
  });

  it("addOperator + addLink yields one explanation on the new operator, none for the link", async () => {
    const h = harness();
    const target = { ...operator("c"), inputPorts: [{ portID: "input-0" }] };
    const link = {
      id: "link-ac",
      rationale: "wire a into c",
      op: "addLink" as const,
      link: {
        linkID: "l1",
        source: { operatorID: "a", portID: "output-0" },
        target: { operatorID: "c", portID: "input-0" },
      },
    };
    const p = await h.service.createFromDraft(
      draftOf(h, [
        { id: "add-c", rationale: "make c", op: "addOperator" as const, operator: target, position: { x: 10, y: 20 } },
        link,
      ]),
    );
    const notes = (await h.service.state(ANA, ANA_TOKEN, WID)).annotations.filter(a => a.proposalId === p.id);
    expect(notes.map(a => [a.operatorId, a.text])).toEqual([["c", "make c"]]);
  });

  it("identical notes on the same operator in one proposal are stored once", async () => {
    const h = harness();
    const p = await h.service.createFromDraft(
      draftOf(h, [addOp("c", "same words"), setProps("c", { x: 1 }, "same words")]),
    );
    const notes = (await h.service.state(ANA, ANA_TOKEN, WID)).annotations.filter(a => a.proposalId === p.id);
    expect(notes.map(a => [a.operatorId, a.text])).toEqual([["c", "same words"]]);
  });

  it("auto edit mode applies the commands at once (revertible) and posts a system message", async () => {
    const h = harness();
    await h.service.updateSettings(ANA, ANA_TOKEN, WID, { edit: "auto" });
    const p = await h.service.createFromDraft(draftOf(h, [setProps("a", { x: 1 }), addOp("c")]));
    expect(p).toMatchObject({ status: "accepted", mode: "auto" });
    expect(h.writer.calls).toHaveLength(1);
    expect(h.systemMessages).toEqual(["Texera applied proposal #1 (2 changes)"]);
    const stored = await h.repo.getProposal(p.id);
    expect(stored?.revertCommands?.length).toBeGreaterThan(0);
    expect(stored?.appliedRevisions).not.toBeNull();
  });

  it('input.mode "propose" overrides the workflow setting "auto"', async () => {
    const h = harness();
    await h.service.updateSettings(ANA, ANA_TOKEN, WID, { edit: "auto" });
    const p = await h.service.createFromDraft({ ...draftOf(h, [setProps("a", { x: 1 })]), mode: "propose" });
    expect(p).toMatchObject({ status: "pending", mode: "propose" });
    expect(h.writer.calls).toHaveLength(0);
  });

  it("a read-only requester never gets auto mode: the draft is proposed", async () => {
    const h = harness();
    await h.service.updateSettings(ANA, ANA_TOKEN, WID, { edit: "auto" });
    const p = await h.service.createFromDraft(draftOf(h, [setProps("a", { x: 1 })], { token: BEN_TOKEN }));
    expect(p).toMatchObject({ status: "pending", mode: "propose" });
    expect(h.writer.calls).toHaveLength(0);
  });
});

describe("proposal service: accept, reject, revert", () => {
  it("accept applies through the writer, releases locks, activates annotations and posts the summary", async () => {
    const h = harness();
    await h.service.acquireTurnLocks(WID, ["a"], { turnId: TURN_ID, agentName: "Texera" });
    const p = await h.service.createFromDraft(draftOf(h, [setProps("a", { x: 1 }, "raise x")]));

    const { proposal, warnings } = await h.service.accept(ANA, ANA_TOKEN, p.id);
    expect(warnings).toEqual([]);
    expect(proposal).toMatchObject({ status: "accepted", decidedBy: { uid: ANA.uid, name: "Ana" } });
    expect(h.writer.calls).toHaveLength(1);
    expect(h.writer.calls[0].agent.label).toBe("Texera (proposal #1)");
    expect(h.texera.state.content.operators[0].operatorProperties).toEqual(expect.objectContaining({ x: 1 }));

    const state = await h.service.state(ANA, ANA_TOKEN, WID);
    expect(state.locks).toEqual([]);
    expect(state.annotations).toEqual([expect.objectContaining({ text: "raise x", status: "active" })]);
    expect(h.systemMessages).toEqual(["Ana accepted Texera's proposal #1 (1 changes)"]);
    expect(h.frames.map(f => f.type)).toEqual(expect.arrayContaining(["lock.released", "proposal.updated"]));

    const stored = await h.repo.getProposal(p.id);
    expect(stored?.revertCommands).toHaveLength(1);
    expect(stored?.appliedRevisions).toEqual(expect.objectContaining({ a: expect.any(String) }));
  });

  it("accept of a proposal whose entities changed is refused: 409, stale, conflicts name who changed them", async () => {
    const h = harness();
    const p = await h.service.createFromDraft(draftOf(h, [setProps("a", { x: 1 })]));
    await h.ledger.insert({
      wid: WID,
      authorKind: "user",
      authorUid: BEN.uid,
      authorName: "Ben",
      op: "setProperties",
      entityId: "a",
      before: null,
      after: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    h.texera.state.content.operators[0].operatorProperties = { y: 9 };

    const err = await expectError(h.service.accept(ANA, ANA_TOKEN, p.id), 409);
    expect(err.body.conflicts).toEqual([expect.objectContaining({ entityId: "a", by: "Ben" })]);
    expect((await h.repo.getProposal(p.id))?.status).toBe("stale");
    expect(h.writer.calls).toHaveLength(0);
  });

  it("a change to an operator the proposal only reads is a warning, and the accept still applies", async () => {
    const h = harness();
    const p = await h.service.createFromDraft(draftOf(h, [annotateOp("a", "looks fine"), addOp("c")]));
    h.texera.state.content.operators[0].operatorProperties = { touched: true };
    const { proposal, warnings } = await h.service.accept(ANA, ANA_TOKEN, p.id);
    expect(proposal.status).toBe("accepted");
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("changed since the proposal was made");
  });

  it("with proposalApprover=requester only the requester can accept", async () => {
    const h = harness();
    await h.service.updateSettings(ANA, ANA_TOKEN, WID, { proposalApprover: "requester" });
    h.texera.state.readonlyTokens.delete(CY_TOKEN);
    const p = await h.service.createFromDraft(draftOf(h, [setProps("a", { x: 1 })]));
    const err = await expectError(h.service.accept(CY, CY_TOKEN, p.id), 403);
    expect(err.message).toContain("requester");
    await expect(h.service.accept(ANA, ANA_TOKEN, p.id)).resolves.toMatchObject({ proposal: { status: "accepted" } });
  });

  it("read-only users cannot accept, and an unknown proposal is 404", async () => {
    const h = harness();
    const p = await h.service.createFromDraft(draftOf(h, [setProps("a", { x: 1 })]));
    await expectError(h.service.accept(BEN, BEN_TOKEN, p.id), 403);
    await expectError(h.service.accept(ANA, ANA_TOKEN, "99999999-9999-4999-8999-999999999999"), 404);
  });

  it("two parallel accepts of one proposal: one applies, the other is refused with 409", async () => {
    const h = harness();
    const p = await h.service.createFromDraft(draftOf(h, [setProps("a", { x: 1 })]));
    const results = await Promise.allSettled([
      h.service.accept(ANA, ANA_TOKEN, p.id),
      h.service.accept(ANA, ANA_TOKEN, p.id),
    ]);
    const ok = results.filter(r => r.status === "fulfilled");
    const refused = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(ok).toHaveLength(1);
    expect(refused).toHaveLength(1);
    expect((refused[0].reason as ProposalError).status).toBe(409);
    expect(h.writer.calls).toHaveLength(1);
  });

  it("reject releases locks, resolves draft annotations and posts a message", async () => {
    const h = harness();
    await h.service.acquireTurnLocks(WID, ["a"], { turnId: TURN_ID, agentName: "Texera" });
    const p = await h.service.createFromDraft(draftOf(h, [setProps("a", { x: 1 }, "why")]));
    const rejected = await h.service.reject(ANA, ANA_TOKEN, p.id);
    expect(rejected.status).toBe("rejected");
    const state = await h.service.state(ANA, ANA_TOKEN, WID);
    expect(state.locks).toEqual([]);
    expect(state.annotations).toEqual([]);
    expect(h.systemMessages).toEqual(["Ana rejected Texera's proposal #1"]);
    await expectError(h.service.accept(ANA, ANA_TOKEN, p.id), 409);
  });

  it("revert undoes an accepted proposal and marks it reverted", async () => {
    const h = harness();
    const p = await h.service.createFromDraft(draftOf(h, [setProps("a", { x: 1 })]));
    await h.service.accept(ANA, ANA_TOKEN, p.id);
    const reverted = await h.service.revert(ANA, ANA_TOKEN, p.id);
    expect(reverted.status).toBe("reverted");
    expect(h.texera.state.content.operators[0].operatorProperties).not.toHaveProperty("x");
    expect(h.systemMessages.at(-1)).toBe("Ana reverted Texera's proposal #1");
  });

  it("revert is refused with 409 and conflicts when the entities changed since the proposal was applied", async () => {
    const h = harness();
    const p = await h.service.createFromDraft(draftOf(h, [setProps("a", { x: 1 })]));
    await h.service.accept(ANA, ANA_TOKEN, p.id);
    h.texera.state.content.operators[0].operatorProperties = { x: 5 };
    const err = await expectError(h.service.revert(ANA, ANA_TOKEN, p.id), 409);
    expect(err.body.conflicts).toEqual([expect.objectContaining({ entityId: "a" })]);
    expect((await h.repo.getProposal(p.id))?.status).toBe("accepted");
  });

  it("only accepted proposals can be reverted", async () => {
    const h = harness();
    const p = await h.service.createFromDraft(draftOf(h, [setProps("a", { x: 1 })]));
    await expectError(h.service.revert(ANA, ANA_TOKEN, p.id), 409);
  });
});

describe("proposal service: locks, keep, break, expiry", () => {
  it("keep renews the locks of a pending proposal", async () => {
    const h = harness();
    await h.service.acquireTurnLocks(WID, ["a"], { turnId: TURN_ID, agentName: "Texera" });
    const p = await h.service.createFromDraft(draftOf(h, [setProps("a", { x: 1 })]));
    const before = (await h.service.state(ANA, ANA_TOKEN, WID)).locks[0];
    h.advance(600);
    await h.service.keep(ANA, ANA_TOKEN, p.id);
    const after = (await h.service.state(ANA, ANA_TOKEN, WID)).locks[0];
    expect(new Date(after.expiresAt).getTime()).toBeGreaterThan(new Date(before.expiresAt).getTime());
    expect(new Date(after.expiresAt).getTime() - h.clock.now.getTime()).toBe(LOCK_TTL_SECONDS * 1000);
  });

  it("breaking the lock of a pending proposal makes it stale", async () => {
    const h = harness();
    await h.service.acquireTurnLocks(WID, ["a"], { turnId: TURN_ID, agentName: "Texera" });
    const p = await h.service.createFromDraft(draftOf(h, [setProps("a", { x: 1 })]));
    await h.service.breakLock(ANA, ANA_TOKEN, WID, "a");
    const stale = await h.repo.getProposal(p.id);
    expect(stale?.status).toBe("stale");
    expect(stale?.conflicts).toEqual([expect.objectContaining({ entityId: "a", by: "Ana" })]);
    expect((await h.service.state(ANA, ANA_TOKEN, WID)).locks).toEqual([]);
    expect(h.systemMessages.at(-1)).toContain("out of date");
  });

  it("breaking an unlocked operator is 404", async () => {
    const h = harness();
    await expectError(h.service.breakLock(ANA, ANA_TOKEN, WID, "a"), 404);
  });

  it("breaking a turn's lock releases it without touching proposals", async () => {
    const h = harness();
    await h.service.acquireTurnLocks(WID, ["a"], { turnId: TURN_ID, agentName: "Texera" });
    await h.service.breakLock(ANA, ANA_TOKEN, WID, "a");
    expect((await h.service.state(ANA, ANA_TOKEN, WID)).locks).toEqual([]);
  });

  it("turn locks are exclusive: another turn is refused with the holder", async () => {
    const h = harness();
    expect(await h.service.acquireTurnLocks(WID, ["a"], { turnId: TURN_ID, agentName: "Texera" })).toEqual({
      ok: true,
    });
    const other = await h.service.acquireTurnLocks(WID, ["b", "a"], { turnId: "other-turn", agentName: "Texera" });
    expect(other).toEqual({
      ok: false,
      operatorId: "a",
      heldBy: { kind: "turn", id: TURN_ID, agentName: "Texera" },
    });
    expect((await h.service.locks(WID)).map(l => l.operatorId)).toEqual(["a"]);
    await h.service.releaseTurnLocks(WID, TURN_ID);
    expect(await h.service.locks(WID)).toEqual([]);
  });

  it("expired turn locks no longer block other turns", async () => {
    const h = harness();
    await h.service.acquireTurnLocks(WID, ["a"], { turnId: TURN_ID, agentName: "Texera" });
    h.advance(TURN_LOCK_TTL_SECONDS + 1);
    expect(await h.service.acquireTurnLocks(WID, ["a"], { turnId: "next", agentName: "Texera" })).toEqual({ ok: true });
  });

  it("sweepExpired makes pending proposals with expired locks stale", async () => {
    const h = harness();
    await h.service.acquireTurnLocks(WID, ["a"], { turnId: TURN_ID, agentName: "Texera" });
    const p = await h.service.createFromDraft(draftOf(h, [setProps("a", { x: 1 })]));
    h.advance(LOCK_TTL_SECONDS + 1);
    await h.service.sweepExpired();
    expect((await h.repo.getProposal(p.id))?.status).toBe("stale");
    expect(h.systemMessages.at(-1)).toContain("expired");
    expect(await h.service.locks(WID)).toEqual([]);
  });

  it("a user edit to an entity a pending proposal modifies makes it stale (onUserChanges)", async () => {
    const h = harness();
    const p = await h.service.createFromDraft(draftOf(h, [setProps("a", { x: 1 })]));
    const before = structuredClone(h.texera.state.content);
    const after = structuredClone(h.texera.state.content);
    after.operators[0].operatorProperties = { hand: "edited" };
    await h.service.onUserChanges(WID, BEN, before, after);
    const stale = await h.repo.getProposal(p.id);
    expect(stale?.status).toBe("stale");
    expect(stale?.conflicts).toEqual([expect.objectContaining({ entityId: "a", by: "Ben" })]);
  });

  it("a user edit that does not touch a proposal leaves it pending", async () => {
    const h = harness();
    const p = await h.service.createFromDraft(draftOf(h, [setProps("a", { x: 1 })]));
    const before = structuredClone(h.texera.state.content);
    const after = structuredClone(h.texera.state.content);
    after.operators[1].operatorProperties = { hand: "edited" };
    await h.service.onUserChanges(WID, BEN, before, after);
    expect((await h.repo.getProposal(p.id))?.status).toBe("pending");
  });
});

describe("proposal service: state, settings, annotations", () => {
  it("defaults to DEFAULT_AUTONOMY; writers update settings and everyone else is refused", async () => {
    const h = harness();
    expect((await h.service.state(ANA, ANA_TOKEN, WID)).settings).toEqual(DEFAULT_AUTONOMY);
    const updated = await h.service.updateSettings(ANA, ANA_TOKEN, WID, { edit: "auto", runMaxPerTurn: 4 });
    expect(updated).toMatchObject({ edit: "auto", runMaxPerTurn: 4, udf: "prefer-native" });
    expect((await h.service.state(ANA, ANA_TOKEN, WID)).settings).toEqual(updated);
    expect(h.frames).toContainEqual(expect.objectContaining({ type: "settings.updated", wid: WID }));
    await expectError(h.service.updateSettings(BEN, BEN_TOKEN, WID, { edit: "auto" }), 403);
  });

  it("canWrite follows Texera's read-only flag", async () => {
    const h = harness();
    expect((await h.service.state(ANA, ANA_TOKEN, WID)).canWrite).toBe(true);
    expect((await h.service.state(BEN, BEN_TOKEN, WID)).canWrite).toBe(false);
  });

  it("a Texera refusal of the caller's token is 403 for state reads", async () => {
    const h = harness();
    h.texera.state.deniedTokens.add("token-nobody");
    await expectError(h.service.state(ANA, "token-nobody", WID), 403);
  });

  it("resolving an annotation sets it resolved and is idempotent", async () => {
    const h = harness();
    await h.service.createFromDraft(draftOf(h, [annotateOp("a", "note")]));
    const [note] = (await h.service.state(ANA, ANA_TOKEN, WID)).annotations;
    const resolved = await h.service.resolveAnnotation(ANA, ANA_TOKEN, note.id);
    expect(resolved.status).toBe("resolved");
    expect((await h.service.resolveAnnotation(ANA, ANA_TOKEN, note.id)).status).toBe("resolved");
    expect((await h.service.state(ANA, ANA_TOKEN, WID)).annotations).toEqual([]);
  });

  it("removing an operator resolves the annotations on it when the proposal is accepted", async () => {
    const h = harness();
    await h.service.createFromDraft(draftOf(h, [annotateOp("b", "keep an eye")]));
    const p = await h.service.createFromDraft(draftOf(h, [removeOp("b")]));
    await h.service.accept(ANA, ANA_TOKEN, p.id);
    const state = await h.service.state(ANA, ANA_TOKEN, WID);
    expect(state.annotations.filter(a => a.operatorId === "b")).toEqual([]);
  });

  it("uses the chat id the draft carries for system messages", async () => {
    const h = harness();
    const p = await h.service.createFromDraft(draftOf(h, [setProps("a", { x: 1 })]));
    expect(p.chatId).toBe(CHAT_ID);
  });
});

describe("proposal service: review round 1", () => {
  const DEE: SessionUser = { uid: 4, name: "Dee", email: "dee@example.com", role: "REGULAR" };
  const DEE_TOKEN = "token-dee";

  it("auto mode: a draft whose workflow changed since is not applied; it waits as a pending proposal with a review note", async () => {
    const h = harness();
    await h.service.updateSettings(ANA, ANA_TOKEN, WID, { edit: "auto" });
    const draft = draftOf(h, [setProps("a", { x: 1 })]);
    h.texera.state.content.operators[0].operatorProperties = { y: 2 };
    const p = await h.service.createFromDraft(draft);
    expect(p).toMatchObject({ status: "pending", mode: "propose" });
    expect(h.writer.calls).toHaveLength(0);
    expect(h.systemMessages).toEqual(["Changes since the draft — please review proposal #1"]);
  });

  it("a failed auto write leaves no pending proposal: it is stale, its locks are released, and the error is rethrown", async () => {
    const h = harness();
    await h.service.updateSettings(ANA, ANA_TOKEN, WID, { edit: "auto" });
    await h.service.acquireTurnLocks(WID, ["a"], { turnId: TURN_ID, agentName: "Texera" });
    h.writer.failure.on = true;
    await expect(h.service.createFromDraft(draftOf(h, [setProps("a", { x: 1 })]))).rejects.toThrow("write failed");
    const [p] = (await h.service.state(ANA, ANA_TOKEN, WID)).proposals;
    expect(p).toMatchObject({ status: "stale", conflicts: [] });
    expect(await h.service.locks(WID)).toEqual([]);
    expect(h.frames).toContainEqual(expect.objectContaining({ type: "proposal.updated" }));
  });

  it("revert refuses when someone edited an operator the proposal added", async () => {
    const h = harness();
    const p = await h.service.createFromDraft(draftOf(h, [addOp("c", "make c")]));
    await h.service.accept(ANA, ANA_TOKEN, p.id);
    h.texera.state.content.operators.find(o => o.operatorID === "c")!.operatorProperties = { z: 1 };
    const err = await expectError(h.service.revert(ANA, ANA_TOKEN, p.id), 409);
    expect(err.body.conflicts).toEqual([expect.objectContaining({ entityId: "c" })]);
  });

  it("with proposalApprover=requester the workflow owner may decide; other users may not", async () => {
    const h = harness();
    await h.service.updateSettings(ANA, ANA_TOKEN, WID, { proposalApprover: "requester" });
    h.texera.state.ownerName = CY.name;
    h.texera.state.readonlyTokens.delete(CY_TOKEN);
    const first = await h.service.createFromDraft(draftOf(h, [setProps("a", { x: 1 })]));
    const { proposal } = await h.service.accept(CY, CY_TOKEN, first.id);
    expect(proposal.status).toBe("accepted");

    const second = await h.service.createFromDraft(draftOf(h, [setProps("b", { y: 1 })]));
    await expectError(h.service.accept(DEE, DEE_TOKEN, second.id), 403);
    expect((await h.repo.getProposal(second.id))?.status).toBe("pending");
  });

  it("annotate-only drafts from a read-only requester become a pending proposal with draft annotations", async () => {
    const h = harness();
    const p = await h.service.createFromDraft(draftOf(h, [annotateOp("a", "hint")], { token: BEN_TOKEN }));
    expect(p).toMatchObject({ status: "pending", mode: "propose" });
    expect(h.writer.calls).toHaveLength(0);
    const state = await h.service.state(ANA, ANA_TOKEN, WID);
    expect(state.annotations).toEqual([expect.objectContaining({ text: "hint", status: "draft", proposalId: p.id })]);

    const { proposal } = await h.service.accept(ANA, ANA_TOKEN, p.id);
    expect(proposal.status).toBe("accepted");
    const after = await h.service.state(ANA, ANA_TOKEN, WID);
    expect(after.annotations).toEqual([expect.objectContaining({ text: "hint", status: "active" })]);
  });

  it("a read-only annotate-only proposal gets a chat card while it waits for a writer", async () => {
    const h = harness();
    const p = await h.service.createFromDraft(draftOf(h, [annotateOp("a", "hint")], { token: BEN_TOKEN }));
    expect(p.status).toBe("pending");
    expect(h.attached).toEqual([{ messageId: expect.any(String), proposalId: p.id }]);
  });

  it("a failing chat write after an accept does not fail the accept", async () => {
    const h = harness();
    const p = await h.service.createFromDraft(draftOf(h, [setProps("a", { x: 1 })]));
    h.chatFailure.on = true;
    const { proposal } = await h.service.accept(ANA, ANA_TOKEN, p.id);
    expect(proposal.status).toBe("accepted");
    expect((await h.repo.getProposal(p.id))?.status).toBe("accepted");
  });

  it("a failing chat write after a revert does not fail the revert", async () => {
    const h = harness();
    const p = await h.service.createFromDraft(draftOf(h, [setProps("a", { x: 1 })]));
    await h.service.accept(ANA, ANA_TOKEN, p.id);
    h.chatFailure.on = true;
    const reverted = await h.service.revert(ANA, ANA_TOKEN, p.id);
    expect(reverted.status).toBe("reverted");
    expect((await h.repo.getProposal(p.id))?.status).toBe("reverted");
  });
});

describe("proposal service: review round 2", () => {
  const event = (authorName: string, entityId: string, id: number) => ({
    wid: WID,
    authorKind: "user" as const,
    authorUid: 9,
    authorName,
    op: "setProperties",
    entityId,
    before: null,
    after: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    id,
  });

  it("a stale accept still answers 409 when the chat write for the stale note fails", async () => {
    const h = harness();
    const p = await h.service.createFromDraft(draftOf(h, [setProps("a", { x: 1 })]));
    h.texera.state.content.operators[0].operatorProperties = { y: 2 };
    h.chatFailure.on = true;
    const err = await expectError(h.service.accept(ANA, ANA_TOKEN, p.id), 409);
    expect(err.body.proposal).toMatchObject({ status: "stale" });
    expect((await h.repo.getProposal(p.id))?.status).toBe("stale");
  });

  it("an accept where every command fails is not accepted: 409 'None of the changes could be applied', stale", async () => {
    const h = harness();
    // "ghost" does not exist, so the draft is valid as written but every command fails when applied.
    const p = await h.service.createFromDraft(draftOf(h, [setProps("ghost", { x: 1 })]));
    const err = await expectError(h.service.accept(ANA, ANA_TOKEN, p.id), 409);
    expect(err.message).toBe("None of the changes could be applied");
    expect(err.body.proposal).toMatchObject({ status: "stale" });
    expect((await h.repo.getProposal(p.id))?.status).toBe("stale");
    expect(h.systemMessages.at(-1)).toContain("none of the changes could be applied");
  });

  it("the conflict author is the newest ledger event for the entity, not an older one", async () => {
    const h = harness();
    const p = await h.service.createFromDraft(draftOf(h, [setProps("a", { x: 1 })]));
    await h.ledger.insert(event("Ben", "a", 0));
    await h.ledger.insert(event("Cy", "a", 0));
    h.texera.state.content.operators[0].operatorProperties = { y: 2 };
    const err = await expectError(h.service.accept(ANA, ANA_TOKEN, p.id), 409);
    expect(err.body.conflicts).toEqual([expect.objectContaining({ entityId: "a", by: "Cy" })]);
  });

  it("sweepExpired deletes expired turn locks and publishes lock.released", async () => {
    const h = harness();
    await h.service.acquireTurnLocks(WID, ["a"], { turnId: TURN_ID, agentName: "Texera" });
    h.advance(TURN_LOCK_TTL_SECONDS + 1);
    await h.service.sweepExpired();
    expect(await h.service.locks(WID)).toEqual([]);
    expect(h.frames).toContainEqual(expect.objectContaining({ type: "lock.released", operatorId: "a" }));
  });
});

describe("proposal service: staleAllPending", () => {
  it("marks every pending proposal stale with the reason, and returns how many", async () => {
    const h = harness();
    const p1 = await h.service.createFromDraft(draftOf(h, [setProps("a", { x: 1 })]));
    const p2 = await h.service.createFromDraft(draftOf(h, [setProps("b", { y: 1 })]));
    expect(await h.service.staleAllPending(WID, ANA, "restored an older version")).toBe(2);
    expect((await h.repo.getProposal(p1.id))?.status).toBe("stale");
    expect((await h.repo.getProposal(p2.id))?.status).toBe("stale");
    expect(h.systemMessages.at(-1)).toContain("restored an older version (by Ana)");
  });
});

describe("proposal service: runExclusive", () => {
  it("an accept waits for exclusive work on the same workflow (restore races accept)", async () => {
    const h = harness();
    const p = await h.service.createFromDraft(draftOf(h, [setProps("a", { x: 1 })]));
    let release!: () => void;
    const gate = new Promise<void>(r => (release = r));
    const exclusive = h.service.runExclusive(WID, async () => {
      await gate;
      return "restored";
    });
    const accepted = h.service.accept(ANA, ANA_TOKEN, p.id);
    await new Promise(r => setTimeout(r, 10));
    expect(h.writer.calls).toHaveLength(0);
    release();
    expect(await exclusive).toBe("restored");
    await accepted;
    expect(h.writer.calls).toHaveLength(1);
  });

  it("the locked staleAllPending does not deadlock when called inside runExclusive", async () => {
    const h = harness();
    await h.service.createFromDraft(draftOf(h, [setProps("a", { x: 1 })]));
    const count = await h.service.runExclusive(WID, locked => locked.staleAllPending(WID, ANA, "restored"));
    expect(count).toBe(1);
  });
});

describe("proposal service: canvas layout of added operators", () => {
  it("the draft stores added operators on a free spot, not on top of an existing one", async () => {
    const h = harness();
    h.texera.state.content.operatorPositions = { a: { x: 0, y: 0 } };
    const p = await h.service.createFromDraft(draftOf(h, [addOp("c")]));
    const position = (p.commands[0] as { position: { x: number; y: number } }).position;
    expect(position).not.toEqual({ x: 10, y: 20 });
    expect(position).not.toEqual({ x: 0, y: 0 });
  });

  it("accept lays out again against the current content and applies the laid-out position", async () => {
    const h = harness();
    const p = await h.service.createFromDraft(draftOf(h, [addOp("c")]));
    const stored = (p.commands[0] as { position: { x: number; y: number } }).position;
    // Someone puts an operator where the draft put the new one.
    h.texera.state.content.operatorPositions = { ...h.texera.state.content.operatorPositions, b: stored };
    const expected = layoutAddedOperators(h.texera.state.content, p.commands)[0] as { position: unknown };
    await h.service.accept(ANA, ANA_TOKEN, p.id);
    const applied = h.writer.calls[0].commands[0] as { position: { x: number; y: number } };
    expect(applied.position).toEqual(expected.position);
    expect(applied.position).not.toEqual(stored);
  });
});

describe("proposal service: auto mode lays out against the current content", () => {
  it("an auto draft is placed against the workflow as it is when applied, not as it was when drafted", async () => {
    const h = harness();
    await h.service.updateSettings(ANA, ANA_TOKEN, WID, { edit: "auto" });
    const draft = draftOf(h, [addOp("c")]);
    const draftSpot = (layoutAddedOperators(draft.draftContent, [addOp("c")])[0] as { position: unknown }).position;
    // Someone moves an operator onto the spot the draft chose, after the draft was made.
    h.texera.state.content.operatorPositions = { ...h.texera.state.content.operatorPositions, b: draftSpot as never };
    const expected = (layoutAddedOperators(h.texera.state.content, [addOp("c")])[0] as { position: unknown }).position;
    const p = await h.service.createFromDraft(draft);
    expect(p.status).toBe("accepted");
    const applied = h.writer.calls[0].commands[0] as { position: unknown };
    expect(applied.position).toEqual(expected);
    expect(applied.position).not.toEqual(draftSpot);
  });
});

describe("proposal service: origin and live drafts", () => {
  const PRIVATE: ProposalOrigin = { chatVisibility: "private", ownerName: "Ana" };

  it("stores the private origin of a draft on the proposal and in the DTO", async () => {
    const h = harness();
    const p = await h.service.createFromDraft({
      ...draftOf(h, [setProps("a", { x: 1 })]),
      origin: PRIVATE,
    });
    expect(p.origin).toEqual(PRIVATE);
    expect((await h.repo.getProposal(p.id))?.origin).toEqual(PRIVATE);
    const state = await h.service.state(ANA, ANA_TOKEN, WID);
    expect(state.proposals[0].origin).toEqual(PRIVATE);
  });

  it("a draft without an origin is a group proposal", async () => {
    const h = harness();
    const p = await h.service.createFromDraft(draftOf(h, [setProps("a", { x: 1 })]));
    expect(p.origin).toEqual(GROUP_ORIGIN);
    expect((await h.repo.getProposal(p.id))?.origin).toEqual(GROUP_ORIGIN);
  });

  it("state reports the live drafts of the workflow, oldest first", async () => {
    const h = harness();
    const base = {
      wid: WID,
      chatId: CHAT_ID,
      agent: AGENT,
      requestedBy: { uid: ANA.uid, name: ANA.name },
      origin: GROUP_ORIGIN,
      commands: [],
    };
    h.drafts.update({ ...base, turnId: "t-late", updatedAt: "2026-12-07T10:00:05.000Z" });
    h.drafts.update({ ...base, turnId: "t-early", updatedAt: "2026-12-07T10:00:01.000Z" });
    h.drafts.update({ ...base, wid: 7, turnId: "t-other", updatedAt: "2026-12-07T10:00:00.000Z" });
    const state = await h.service.state(ANA, ANA_TOKEN, WID);
    expect(state.drafts.map(d => d.turnId)).toEqual(["t-early", "t-late"]);
  });

  it("state has no drafts when the service has no draft board", async () => {
    const h = harness();
    const bare = createProposalService({
      repo: h.repo,
      writer: { apply: async () => ({ before: {} as never, after: {} as never, errors: [] }) },
      chat: { postSystem: async () => {}, attachRun: async () => {}, attachProposal: async () => {} },
      hub: createEventHub(),
      texera: h.texera.texera,
      collabState: { rooms: new Map() } as never,
      ledger: createMemoryChangeStore(),
    });
    expect((await bare.state(ANA, ANA_TOKEN, WID)).drafts).toEqual([]);
  });
});

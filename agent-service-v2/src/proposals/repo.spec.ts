import { describe, expect, it } from "vitest";
import { DEFAULT_AUTONOMY, GROUP_ORIGIN, type Command, type ProposalOrigin } from "@texera-v2/protocol";
import { createMemoryProposalRepo, toProposal, type NewProposal } from "./repo";

const T0 = new Date("2026-12-07T10:00:00.000Z");
const later = (seconds: number) => new Date(T0.getTime() + seconds * 1000);
const CHAT = "11111111-1111-4111-8111-111111111111";
const TURN = "22222222-2222-4222-8222-222222222222";

function newProposal(overrides: Partial<NewProposal> = {}): NewProposal {
  const commands: Command[] = [{ id: "c1", rationale: "x", op: "setProperties", operatorId: "a", set: { x: 1 } }];
  return {
    wid: 42,
    chatId: CHAT,
    messageId: null,
    turnId: TURN,
    agent: { handle: "texera", name: "Texera" },
    requestedBy: { uid: 1, name: "Ana" },
    title: "t",
    commands,
    baseRevisions: { a: "00000000" },
    draftContent: null,
    mode: "propose",
    status: "pending",
    origin: GROUP_ORIGIN,
    createdAt: T0,
    ...overrides,
  };
}

const holder = (id: string, kind: "turn" | "proposal" = "turn") => ({ kind, id, agentName: "Texera" });

describe("proposal repo: proposals", () => {
  it("numbers proposals per workflow, starting at 1", async () => {
    const repo = createMemoryProposalRepo();
    const a = await repo.insertProposal(newProposal());
    const b = await repo.insertProposal(newProposal());
    const other = await repo.insertProposal(newProposal({ wid: 7 }));
    expect([a.number, b.number, other.number]).toEqual([1, 2, 1]);
  });

  it("updates status, decision and revert data", async () => {
    const repo = createMemoryProposalRepo();
    const p = await repo.insertProposal(newProposal());
    const updated = await repo.updateProposal(p.id, {
      status: "accepted",
      decidedBy: { uid: 1, name: "Ana" },
      decidedAt: later(5),
      revertCommands: [],
      appliedRevisions: { a: "11111111" },
    });
    expect(updated).toMatchObject({
      status: "accepted",
      decidedBy: { uid: 1, name: "Ana" },
      decidedAt: later(5).toISOString(),
      revertCommands: [],
      appliedRevisions: { a: "11111111" },
    });
    expect((await repo.getProposal(p.id))?.status).toBe("accepted");
  });

  it("listForWid returns pending proposals and the 20 most recent decided ones, newest first", async () => {
    const repo = createMemoryProposalRepo();
    const pending = await repo.insertProposal(newProposal());
    for (let i = 0; i < 25; i++) {
      const p = await repo.insertProposal(newProposal());
      await repo.updateProposal(p.id, { status: "rejected" });
    }
    const visible = await repo.listForWid(42);
    expect(visible).toHaveLength(21);
    expect(visible.map(p => p.number)).toEqual([...visible.map(p => p.number)].sort((x, y) => y - x));
    expect(visible.find(p => p.id === pending.id)?.status).toBe("pending");
    // Decided: numbers 2..26; the 20 newest (7..26) stay, 2..6 drop out.
    expect(visible.some(p => p.number === 6)).toBe(false);
    expect(visible.some(p => p.number === 7)).toBe(true);
  });

  it("listPending returns only pending proposals of the workflow, oldest first", async () => {
    const repo = createMemoryProposalRepo();
    const a = await repo.insertProposal(newProposal());
    const b = await repo.insertProposal(newProposal());
    await repo.insertProposal(newProposal({ wid: 7 }));
    await repo.updateProposal(a.id, { status: "stale" });
    expect((await repo.listPending(42)).map(p => p.id)).toEqual([b.id]);
  });
});

describe("proposal repo: origin", () => {
  const PRIVATE: ProposalOrigin = { chatVisibility: "private", ownerName: "Ben" };

  it("keeps the origin of a private proposal", async () => {
    const repo = createMemoryProposalRepo();
    const p = await repo.insertProposal(newProposal({ origin: PRIVATE }));
    expect(p.origin).toEqual(PRIVATE);
    expect((await repo.getProposal(p.id))?.origin).toEqual(PRIVATE);
    expect((await repo.listPending(42))[0].origin).toEqual(PRIVATE);
  });

  it("a group proposal carries the group origin", async () => {
    const repo = createMemoryProposalRepo();
    const p = await repo.insertProposal(newProposal());
    expect(p.origin).toEqual(GROUP_ORIGIN);
  });

  it("a legacy row with a null origin maps to the group origin", () => {
    const row = {
      id: "00000000-0000-4000-8000-000000000001",
      wid: 42,
      number: 1,
      chatId: CHAT,
      messageId: null,
      turnId: TURN,
      agentHandle: "texera",
      agentName: "Texera",
      requestedByUid: 1,
      requestedByName: "Ana",
      title: "t",
      commands: [],
      baseRevisions: {},
      draftContent: null,
      revertCommands: null,
      appliedRevisions: null,
      status: "pending",
      mode: "propose",
      conflicts: [],
      origin: null,
      decidedByUid: null,
      decidedByName: null,
      decidedAt: null,
      createdAt: T0,
    } as unknown as Parameters<typeof toProposal>[0];
    expect(toProposal(row).origin).toEqual(GROUP_ORIGIN);
    expect(toProposal({ ...row, origin: PRIVATE }).origin).toEqual(PRIVATE);
  });
});

describe("proposal repo: locks", () => {
  it("acquires every operator for one holder, or nothing", async () => {
    const repo = createMemoryProposalRepo();
    expect(await repo.acquireLocks(42, ["a", "b"], holder("t1"), later(600), T0)).toEqual({ ok: true });
    const conflict = await repo.acquireLocks(42, ["c", "b"], holder("t2"), later(600), T0);
    expect(conflict).toEqual({ ok: false, operatorId: "b", heldBy: holder("t1") });
    expect((await repo.listLocks(42, T0)).map(l => l.operatorId).sort()).toEqual(["a", "b"]);
  });

  it("the same holder re-acquires its own locks", async () => {
    const repo = createMemoryProposalRepo();
    await repo.acquireLocks(42, ["a"], holder("t1"), later(600), T0);
    expect(await repo.acquireLocks(42, ["a"], holder("t1"), later(900), later(10))).toEqual({ ok: true });
  });

  it("expired locks are ignored and overwritten, and not listed", async () => {
    const repo = createMemoryProposalRepo();
    await repo.acquireLocks(42, ["a"], holder("t1"), later(60), T0);
    expect(await repo.listLocks(42, later(61))).toEqual([]);
    expect(await repo.acquireLocks(42, ["a"], holder("t2"), later(600), later(61))).toEqual({ ok: true });
    expect((await repo.listLocks(42, later(61)))[0].holder.id).toBe("t2");
  });

  it("moves a turn's locks to a proposal with a new expiry", async () => {
    const repo = createMemoryProposalRepo();
    await repo.acquireLocks(42, ["a", "b"], holder("t1"), later(600), T0);
    const moved = await repo.moveLocks(42, "t1", holder("p1", "proposal"), later(1800), later(5));
    expect(moved).toHaveLength(2);
    const locks = await repo.listLocks(42, later(5));
    expect(locks.every(l => l.holder.kind === "proposal" && l.holder.id === "p1")).toBe(true);
    expect(locks[0].expiresAt).toBe(later(1800).toISOString());
  });

  it("renews the locks of a holder", async () => {
    const repo = createMemoryProposalRepo();
    await repo.acquireLocks(42, ["a"], holder("p1", "proposal"), later(600), T0);
    const renewed = await repo.renewLocks(42, "p1", later(1800), later(100));
    expect(renewed[0].expiresAt).toBe(later(1800).toISOString());
  });

  it("releases every lock of a holder, and one operator on break", async () => {
    const repo = createMemoryProposalRepo();
    await repo.acquireLocks(42, ["a", "b"], holder("p1", "proposal"), later(600), T0);
    await repo.acquireLocks(42, ["c"], holder("t9"), later(600), T0);
    expect((await repo.releaseLocks(42, "p1")).sort()).toEqual(["a", "b"]);
    expect((await repo.releaseOperator(42, "c"))?.holder.id).toBe("t9");
    expect(await repo.releaseOperator(42, "c")).toBeNull();
    expect(await repo.listLocks(42, T0)).toEqual([]);
  });

  it("reports proposal holders with expired locks", async () => {
    const repo = createMemoryProposalRepo();
    await repo.acquireLocks(42, ["a"], holder("p1", "proposal"), later(60), T0);
    await repo.acquireLocks(42, ["b"], holder("p2", "proposal"), later(600), T0);
    expect(await repo.expiredHolders(later(61))).toEqual([{ wid: 42, holderId: "p1" }]);
  });
});

describe("proposal repo: annotations and settings", () => {
  const author = { kind: "agent" as const, handle: "texera", name: "Texera", turnId: TURN };

  it("inserts annotations and moves them between statuses", async () => {
    const repo = createMemoryProposalRepo();
    const a = await repo.insertAnnotation({
      wid: 42,
      operatorId: "a",
      kind: "explanation",
      text: "why",
      author,
      proposalId: "p1",
      chatId: CHAT,
      messageId: null,
      status: "draft",
      createdAt: T0,
    });
    expect(await repo.listAnnotations(42, ["draft", "active"])).toHaveLength(1);
    expect(await repo.listAnnotations(42, ["resolved"])).toEqual([]);

    const active = await repo.moveProposalAnnotations("p1", ["draft"], "active");
    expect(active.map(x => x.status)).toEqual(["active"]);
    expect((await repo.getAnnotation(a.id))?.status).toBe("active");

    const resolved = await repo.updateAnnotation(a.id, { status: "resolved" });
    expect(resolved.status).toBe("resolved");
    expect(await repo.moveProposalAnnotations("p1", ["draft", "active"], "resolved")).toEqual([]);
  });

  it("stores settings per workflow, with defaults left to the caller", async () => {
    const repo = createMemoryProposalRepo();
    expect(await repo.getSettings(42)).toBeNull();
    await repo.putSettings(42, { ...DEFAULT_AUTONOMY, edit: "auto" }, 1, T0);
    expect((await repo.getSettings(42))?.edit).toBe("auto");
    expect(await repo.getSettings(7)).toBeNull();
  });
});

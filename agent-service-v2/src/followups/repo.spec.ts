import { describe, expect, it } from "vitest";
import { createMemoryFollowUpRepo, FINISHED_LIST_LIMIT, type NewFollowUp } from "./repo";
import { CHAT, MSG, TURN } from "./testkit";

const base = (createdAt: string, chatId = CHAT): NewFollowUp => ({
  chatId,
  wid: 42,
  threadRootId: null,
  messageId: MSG,
  sourceTurnId: TURN,
  note: "check",
  dueAt: "2026-12-01T12:00:00.000Z",
  requestedBy: { uid: 1, name: "Ana" },
  agent: { handle: "texera", name: "Texera" },
  createdAt,
});

const at = (i: number) => new Date(Date.UTC(2026, 11, 1, 0, 0, i)).toISOString();

describe("memory follow-up repo", () => {
  it("inserts pending rows and maps dates to ISO strings without the source turn", async () => {
    const repo = createMemoryFollowUpRepo();
    const f = await repo.insert(base(at(1)));
    expect(f).toMatchObject({ status: "pending", detail: null, turnId: null, createdAt: at(1) });
    expect(f).not.toHaveProperty("sourceTurnId");
    expect(await repo.get(f.id)).toEqual(f);
    expect(await repo.get("missing")).toBeNull();
  });

  it("updates status, detail and turn id", async () => {
    const repo = createMemoryFollowUpRepo();
    const f = await repo.insert(base(at(1)));
    const done = await repo.update(f.id, { status: "done", turnId: TURN });
    expect(done).toMatchObject({ status: "done", turnId: TURN, detail: null });
    expect(await repo.countPending(CHAT)).toBe(0);
  });

  it("lists every pending follow-up and the 10 most recent finished ones, newest first", async () => {
    const repo = createMemoryFollowUpRepo();
    const finished = [];
    for (let i = 0; i < FINISHED_LIST_LIMIT + 2; i++) {
      const f = await repo.insert(base(at(i)));
      await repo.update(f.id, { status: "done" });
      finished.push(f.id);
    }
    const pending = await repo.insert(base(at(0)));

    const list = await repo.listForChat(CHAT);
    expect(list).toHaveLength(FINISHED_LIST_LIMIT + 1);
    expect(list[0].id).toBe(pending.id);
    expect(list.slice(1).map(f => f.id)).toEqual(finished.slice(2).reverse());
  });

  it("update is conditional on pending: null for unknown or already decided rows", async () => {
    const repo = createMemoryFollowUpRepo();
    const f = await repo.insert(base(at(1)));
    expect(await repo.update("missing", { status: "failed" })).toBeNull();
    expect(await repo.update(f.id, { status: "done", turnId: TURN })).toMatchObject({ status: "done" });
    expect(await repo.update(f.id, { status: "cancelled", detail: "late" })).toBeNull();
    expect(await repo.get(f.id)).toMatchObject({ status: "done", turnId: TURN, detail: null });
  });

  it("keeps chats apart", async () => {
    const repo = createMemoryFollowUpRepo();
    await repo.insert(base(at(1)));
    await repo.insert(base(at(2), "55555555-5555-4555-8555-555555555555"));
    expect(await repo.countPending(CHAT)).toBe(1);
    expect(await repo.listPending()).toHaveLength(2);
  });

  it("cancels the pending follow-ups of one chat and returns the rows it changed", async () => {
    const repo = createMemoryFollowUpRepo();
    const a = await repo.insert(base(at(1)));
    const done = await repo.insert(base(at(2)));
    await repo.update(done.id, { status: "done" });
    await repo.insert(base(at(3), "55555555-5555-4555-8555-555555555555"));

    const changed = await repo.cancelPendingForChat(CHAT, "Cancelled: the chat was archived");
    expect(changed.map(f => f.id)).toEqual([a.id]);
    expect(changed[0]).toMatchObject({ status: "cancelled", detail: "Cancelled: the chat was archived" });
    expect(await repo.countPending(CHAT)).toBe(0);
  });
});

import { describe, expect, it } from "vitest";
import { createLedger } from "./service";
import { createMemoryChangeStore } from "./store";
import { operator, workflow } from "../collab/fixtures";

function setup(coalesceMs = 5000) {
  const store = createMemoryChangeStore();
  let clock = 1_000_000;
  const ledger = createLedger(store, { coalesceMs, now: () => clock });
  return { store, ledger, advance: (ms: number) => (clock += ms) };
}

const withA = (value: number) => workflow({ operators: [operator("a", { v: value })] });

describe("createLedger.record", () => {
  it("returns DTOs for each stored change", async () => {
    const { ledger } = setup();
    const dtos = await ledger.record(7, { kind: "user", uid: 1, name: "alice" }, workflow(), withA(1));
    expect(dtos).toHaveLength(1);
    expect(dtos[0]).toMatchObject({
      id: 1,
      wid: 7,
      authorKind: "user",
      authorUid: 1,
      authorName: "alice",
      op: "addOperator",
      entityId: "a",
      before: null,
    });
    expect(typeof dtos[0].createdAt).toBe("string");
  });

  it("merges repeated edits by the same author on the same entity within the window, keeping the first before", async () => {
    const { store, ledger, advance } = setup(5000);
    const alice = { kind: "user" as const, uid: 1, name: "alice" };
    await ledger.record(7, alice, withA(0), withA(1));
    advance(1000);
    await ledger.record(7, alice, withA(1), withA(2));
    advance(1000);
    const dtos = await ledger.record(7, alice, withA(2), withA(3));

    expect(store.rows).toHaveLength(1);
    expect(dtos[0]).toMatchObject({ id: 1, op: "setProperties", before: { v: 0 }, after: { v: 3 } });
  });

  it("merges the second setProperties into one row keeping the original before value", async () => {
    const { store, ledger, advance } = setup(5000);
    const alice = { kind: "user" as const, uid: 1 };
    await ledger.record(7, alice, withA(1), withA(2));
    advance(100);
    await ledger.record(7, alice, withA(2), withA(3));
    const rows = store.rows.filter(r => r.op === "setProperties");
    expect(rows).toHaveLength(1);
    expect(rows[0].before).toEqual({ v: 1 });
    expect(rows[0].after).toEqual({ v: 3 });
  });

  it("starts a new row after the coalesce window passes", async () => {
    const { store, ledger, advance } = setup(5000);
    const alice = { kind: "user" as const, uid: 1 };
    await ledger.record(7, alice, withA(1), withA(2));
    advance(5001);
    await ledger.record(7, alice, withA(2), withA(3));
    expect(store.rows.filter(r => r.op === "setProperties")).toHaveLength(2);
  });

  it("does not merge when another author made the latest change", async () => {
    const { store, ledger } = setup(5000);
    await ledger.record(7, { kind: "user", uid: 1 }, withA(1), withA(2));
    await ledger.record(7, { kind: "user", uid: 2 }, withA(2), withA(3));
    expect(store.rows.filter(r => r.op === "setProperties")).toHaveLength(2);
  });

  it("does not merge across kinds of author, even with the same uid", async () => {
    const { store, ledger } = setup(5000);
    await ledger.record(7, { kind: "user", uid: 1 }, withA(1), withA(2));
    await ledger.record(7, { kind: "agent", uid: 1 }, withA(2), withA(3));
    expect(store.rows.filter(r => r.op === "setProperties")).toHaveLength(2);
  });

  it("does not merge different entities or different ops", async () => {
    const { store, ledger } = setup(5000);
    const alice = { kind: "user" as const, uid: 1 };
    await ledger.record(7, alice, workflow(), workflow({ operators: [operator("a"), operator("b")] }));
    await ledger.record(
      7,
      alice,
      workflow({ operators: [operator("a"), operator("b")] }),
      workflow({ operators: [{ ...operator("a"), customDisplayName: "x" }, operator("b")] }),
    );
    expect(store.rows.map(r => r.op)).toEqual(["addOperator", "addOperator", "renameOperator"]);
  });

  it("records nothing when the snapshots are equal", async () => {
    const { store, ledger } = setup();
    expect(await ledger.record(7, { kind: "user", uid: 1 }, withA(1), withA(1))).toEqual([]);
    expect(store.rows).toHaveLength(0);
  });

  it("keeps changes for different workflows apart", async () => {
    const { store, ledger } = setup(5000);
    const alice = { kind: "user" as const, uid: 1 };
    await ledger.record(7, alice, workflow(), withA(1));
    await ledger.record(8, alice, workflow(), withA(1));
    expect(store.rows.map(r => r.wid)).toEqual([7, 8]);
  });

  it("stores a null author uid for system events", async () => {
    const { store, ledger } = setup();
    await ledger.record(7, { kind: "system" }, workflow(), withA(1));
    expect(store.rows[0]).toMatchObject({ authorKind: "system", authorUid: null, authorName: null });
  });
});

describe("createLedger.append", () => {
  it("stores one event without coalescing", async () => {
    const { store, ledger } = setup(5000);
    await ledger.append(7, { kind: "system" }, { op: "externalReload", entityId: null, before: null, after: null });
    await ledger.append(7, { kind: "system" }, { op: "externalReload", entityId: null, before: null, after: null });
    expect(store.rows.filter(r => r.op === "externalReload")).toHaveLength(2);
  });
});

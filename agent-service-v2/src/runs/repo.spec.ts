import { describe, expect, it } from "vitest";
import { createMemoryRunRepo, type NewRun } from "./repo";

const T0 = new Date("2026-12-08T09:00:00.000Z");
const plan = {
  operators: [{ operatorID: "a", operatorType: "ScanSource" }],
  links: [],
  opsToViewResult: [],
  opsToReuseResult: [],
};
const newRun = (overrides: Partial<NewRun> = {}): NewRun => ({
  wid: 42,
  chatId: "11111111-1111-4111-8111-111111111111",
  messageId: null,
  threadRootId: null,
  turnId: "22222222-2222-4222-8222-222222222222",
  agent: { handle: "texera", name: "Texera" },
  requestedBy: { uid: 1, name: "Ana" },
  reason: "count rows",
  cuid: 7,
  targetOperatorIds: [],
  logicalPlan: plan,
  status: "pending_approval",
  createdAt: T0,
  ...overrides,
});

describe("run repo", () => {
  it("numbers runs per workflow", async () => {
    const repo = createMemoryRunRepo();
    const a = await repo.insertRun(newRun());
    const b = await repo.insertRun(newRun());
    const other = await repo.insertRun(newRun({ wid: 7 }));
    expect([a.number, b.number, other.number]).toEqual([1, 2, 1]);
  });

  it("updates status, summaries, results and decisions", async () => {
    const repo = createMemoryRunRepo();
    const r = await repo.insertRun(newRun());
    const updated = await repo.updateRun(r.id, {
      status: "completed",
      operators: {
        a: {
          state: "Completed",
          inputTuples: 0,
          outputTuples: 3,
          totalRowCount: 3,
          error: null,
          resultMode: "table",
          warnings: [],
        },
      },
      results: { a: { resultMode: "table", rows: [{ x: 1 }], totalRowCount: 3, truncated: true } },
      decidedBy: { uid: 1, name: "Ana" },
      endedAt: T0,
    });
    expect(updated).toMatchObject({
      status: "completed",
      decidedBy: { uid: 1, name: "Ana" },
      endedAt: T0.toISOString(),
    });
    expect(updated.operators.a.outputTuples).toBe(3);
    const again = await repo.getRun(r.id);
    expect(again?.results?.a.truncated).toBe(true);
    expect(again?.logicalPlan).toEqual(plan);
  });

  it("listForWid returns the 20 newest, newest first", async () => {
    const repo = createMemoryRunRepo();
    for (let i = 0; i < 22; i++) await repo.insertRun(newRun());
    const runs = await repo.listForWid(42);
    expect(runs).toHaveLength(20);
    expect(runs[0].number).toBe(22);
    expect(runs[19].number).toBe(3);
  });

  it("countForTurn counts the runs of one agent turn, any status", async () => {
    const repo = createMemoryRunRepo();
    const r = await repo.insertRun(newRun());
    await repo.insertRun(newRun());
    await repo.updateRun(r.id, { status: "denied" });
    expect(await repo.countForTurn("22222222-2222-4222-8222-222222222222")).toBe(2);
    expect(await repo.countForTurn("33333333-3333-4333-8333-333333333333")).toBe(0);
  });

  it("listByStatus returns runs in the given statuses across workflows", async () => {
    const repo = createMemoryRunRepo();
    const a = await repo.insertRun(newRun({ status: "queued" }));
    await repo.insertRun(newRun({ status: "pending_approval", wid: 7 }));
    await repo.updateRun(a.id, { status: "running" });
    const open = await repo.listByStatus(["queued", "running"]);
    expect(open.map(r => r.id)).toEqual([a.id]);
  });
});

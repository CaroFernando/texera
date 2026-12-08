import { QueryClient } from "@tanstack/react-query";
import type { AgentRun, ServerFrame } from "@texera-v2/protocol";
import { describe, expect, it } from "vitest";
import { applyRunFrame, isRunFrame, lastFinishedRun, putRun, runStatsByOperator, runsKey } from "./runs";
import { makeRun } from "./test-fixtures";

const OLD = "2026-01-01T00:00:00.000Z";
const NEW = "2026-01-02T00:00:00.000Z";

describe("isRunFrame", () => {
  it("recognises run frames only", () => {
    const run = makeRun({ id: "r1" });
    expect(isRunFrame({ type: "run.created", topic: "workflow:7", run } as ServerFrame)).toBe(true);
    expect(isRunFrame({ type: "run.updated", topic: "workflow:7", run } as ServerFrame)).toBe(true);
    expect(isRunFrame({ type: "pong" })).toBe(false);
    expect(isRunFrame({ type: "proposal.created", topic: "workflow:7", proposal: {} as never })).toBe(false);
  });
});

describe("putRun", () => {
  it("inserts newest first and replaces by id", () => {
    const older = makeRun({ id: "r1", createdAt: OLD, number: 1 });
    const newer = makeRun({ id: "r2", createdAt: NEW, number: 2 });
    let runs = putRun(putRun([], older), newer);
    expect(runs.map(r => r.id)).toEqual(["r2", "r1"]);

    runs = putRun(runs, { ...older, status: "completed" });
    expect(runs.map(r => r.id)).toEqual(["r2", "r1"]);
    expect(runs[1]?.status).toBe("completed");
  });
});

describe("applyRunFrame", () => {
  it("upserts a run in the cached list", () => {
    const qc = new QueryClient();
    qc.setQueryData<AgentRun[]>(runsKey(7), [makeRun({ id: "r1", status: "queued" })]);
    applyRunFrame(qc, { type: "run.updated", topic: "workflow:7", run: makeRun({ id: "r1", status: "running" }) });
    applyRunFrame(qc, {
      type: "run.created",
      topic: "workflow:7",
      run: makeRun({ id: "r2", createdAt: NEW, number: 2 }),
    });
    expect(qc.getQueryData<AgentRun[]>(runsKey(7))!.map(r => [r.id, r.status])).toEqual([
      ["r2", "completed"],
      ["r1", "running"],
    ]);
  });

  it("leaves runs that are not cached alone", () => {
    const qc = new QueryClient();
    applyRunFrame(qc, { type: "run.created", topic: "workflow:9", run: makeRun({ id: "r1", wid: 9 }) });
    expect(qc.getQueryData(runsKey(9))).toBeUndefined();
  });
});

describe("lastFinishedRun", () => {
  it("is the newest run that is no longer open", () => {
    const runs = [
      makeRun({ id: "open", status: "running", createdAt: NEW, number: 3 }),
      makeRun({ id: "done-new", status: "failed", createdAt: NEW, number: 2 }),
      makeRun({ id: "done-old", status: "completed", createdAt: OLD, number: 1 }),
    ];
    expect(lastFinishedRun(runs)?.id).toBe("done-new");
  });

  it("is null when every run is still open or there are none", () => {
    expect(lastFinishedRun([])).toBeNull();
    expect(lastFinishedRun([makeRun({ id: "r1", status: "queued" })])).toBeNull();
  });
});

describe("runStatsByOperator", () => {
  it("maps each operator summary to rows in, rows out, state and error", () => {
    const run = makeRun({
      id: "r1",
      operators: {
        scan: {
          state: "Completed",
          inputTuples: 0,
          outputTuples: 120,
          totalRowCount: 120,
          error: null,
          resultMode: "table",
          warnings: [],
        },
        filter: {
          state: "Failed",
          inputTuples: 120,
          outputTuples: 0,
          totalRowCount: null,
          error: "bad predicate",
          resultMode: null,
          warnings: [],
        },
      },
    });
    expect(runStatsByOperator(run)).toEqual({
      scan: { rowsIn: 0, rowsOut: 120, state: "Completed", error: null },
      filter: { rowsIn: 120, rowsOut: 0, state: "Failed", error: "bad predicate" },
    });
  });

  it("is empty without a run", () => {
    expect(runStatsByOperator(null)).toEqual({});
  });
});

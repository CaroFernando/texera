import type { ConsoleMessage, WorkflowFatalError, WsapiEvent } from "@texera-v2/protocol";
import { describe, expect, it } from "vitest";
import {
  CONSOLE_CAP_PER_OPERATOR,
  applyEvent,
  createExecutionStore,
  errorsForOperator,
  initialExecutionData,
  resetForRun,
  type ExecutionData,
} from "./store";

const stamp = { seconds: 1, nanos: 0 };

const fatal = (operatorId: string, message = "boom"): WorkflowFatalError => ({
  message,
  details: "",
  operatorId,
  workerId: "w1",
  type: { name: "UserException" },
  timestamp: stamp,
});

const msg = (i: number): ConsoleMessage => ({
  workerId: "w1",
  timestamp: stamp,
  msgType: { name: "INFO" },
  source: "python",
  title: "t",
  message: `line ${i}`,
});

function run(events: WsapiEvent[], from: ExecutionData = initialExecutionData()): ExecutionData {
  return events.reduce(applyEvent, from);
}

describe("applyEvent", () => {
  it("ignores heartbeat responses and paginated-result frames", () => {
    const before = initialExecutionData();
    expect(applyEvent(before, { type: "HeartBeatResponse" })).toBe(before);
    expect(
      applyEvent(before, {
        type: "PaginatedResultEvent",
        requestID: "r",
        operatorID: "op",
        pageIndex: 1,
        table: [],
        schema: [],
        portIndex: 0,
        totalTuples: 0,
      }),
    ).toBe(before);
  });

  describe("WorkflowStateEvent", () => {
    it("sets the execution state", () => {
      const data = run([{ type: "WorkflowStateEvent", state: "Running" }]);
      expect(data.executionState).toBe("Running");
    });

    it("keeps the run flag through Uninitialized and clears it on a finished state", () => {
      let data = resetForRun(initialExecutionData(), 1);
      data = applyEvent(data, { type: "WorkflowStateEvent", state: "Uninitialized" });
      expect(data.runInFlight).toBe(true);
      data = applyEvent(data, { type: "WorkflowStateEvent", state: "Running" });
      expect(data.runInFlight).toBe(true);
      data = applyEvent(data, { type: "WorkflowStateEvent", state: "Completed" });
      expect(data.runInFlight).toBe(false);
    });

    it.each(["Failed", "Killed", "Terminated"] as const)("clears the run flag on %s", state => {
      const data = applyEvent(resetForRun(initialExecutionData(), 1), { type: "WorkflowStateEvent", state });
      expect(data.runInFlight).toBe(false);
    });

    it("marks a run in flight when a non-idle state arrives without a request (reattach)", () => {
      const data = run([{ type: "WorkflowStateEvent", state: "Paused" }]);
      expect(data.runInFlight).toBe(true);
    });
  });

  it("merges OperatorStatisticsUpdateEvent per operator", () => {
    const a = { operatorState: "Running" as const, aggregatedInputRowCount: 1, aggregatedOutputRowCount: 0 };
    const b = { operatorState: "Completed" as const, aggregatedInputRowCount: 5, aggregatedOutputRowCount: 5 };
    let data = run([{ type: "OperatorStatisticsUpdateEvent", operatorStatistics: { op1: a } }]);
    data = applyEvent(data, { type: "OperatorStatisticsUpdateEvent", operatorStatistics: { op2: b } });
    expect(data.operatorStats).toEqual({ op1: a, op2: b });
    data = applyEvent(data, {
      type: "OperatorStatisticsUpdateEvent",
      operatorStatistics: { op1: { ...a, aggregatedOutputRowCount: 9 } },
    });
    expect(data.operatorStats.op1?.aggregatedOutputRowCount).toBe(9);
    expect(data.operatorStats.op2).toEqual(b);
  });

  describe("WebResultUpdateEvent", () => {
    it("records the execution id and a paginated table's total and dirty pages", () => {
      const data = run([
        {
          type: "WebResultUpdateEvent",
          executionId: 11,
          updates: {
            op1: { mode: { type: "PaginationMode" }, totalNumTuples: 120, dirtyPageIndices: [1, 3] },
          },
          tableStats: {},
        },
      ]);
      expect(data.executionId).toBe(11);
      expect(data.resultUpdates.op1).toEqual({ totalRows: 120, dirtyPages: [1, 3] });
    });

    it("replaces a visualization snapshot", () => {
      let data = run([
        {
          type: "WebResultUpdateEvent",
          executionId: 1,
          updates: { viz: { mode: { type: "SetSnapshotMode" }, table: [{ html: "a" }] } },
          tableStats: {},
        },
      ]);
      data = applyEvent(data, {
        type: "WebResultUpdateEvent",
        executionId: 1,
        updates: { viz: { mode: { type: "SetSnapshotMode" }, table: [{ html: "b" }] } },
        tableStats: {},
      });
      expect(data.resultUpdates.viz).toEqual({ snapshot: [{ html: "b" }] });
    });

    it("appends SetDelta rows to the existing snapshot", () => {
      let data = run([
        {
          type: "WebResultUpdateEvent",
          executionId: 1,
          updates: { viz: { mode: { type: "SetSnapshotMode" }, table: [{ n: 1 }] } },
          tableStats: {},
        },
      ]);
      data = applyEvent(data, {
        type: "WebResultUpdateEvent",
        executionId: 1,
        updates: { viz: { mode: { type: "SetDeltaMode" }, table: [{ n: 2 }] } },
        tableStats: {},
      });
      expect(data.resultUpdates.viz?.snapshot).toEqual([{ n: 1 }, { n: 2 }]);
    });

    it("keeps updates of other operators", () => {
      let data = run([
        {
          type: "WebResultUpdateEvent",
          executionId: 1,
          updates: { a: { mode: { type: "PaginationMode" }, totalNumTuples: 1, dirtyPageIndices: [1] } },
          tableStats: {},
        },
      ]);
      data = applyEvent(data, {
        type: "WebResultUpdateEvent",
        executionId: 1,
        updates: { b: { mode: { type: "PaginationMode" }, totalNumTuples: 2, dirtyPageIndices: [1] } },
        tableStats: {},
      });
      expect(Object.keys(data.resultUpdates).sort()).toEqual(["a", "b"]);
    });
  });

  it("ignores event types it does not know (the engine sends many more)", () => {
    const data = run([]);
    for (const type of [
      "WorkerAssignmentUpdateEvent",
      "RegionUpdateEvent",
      "RegionStateEvent",
      "ModifyLogicResponse",
    ]) {
      expect(applyEvent(data, { type, operatorId: "op1", workerIds: [] } as unknown as WsapiEvent)).toBe(data);
    }
  });

  it("a fatal error ends the run as Failed and replaces the error list (like the Angular frontend)", () => {
    let data = run([{ type: "WorkflowErrorEvent", fatalErrors: [fatal("op1", "first")] }]);
    expect(data.executionState).toBe("Failed");
    expect(data.runInFlight).toBe(false);
    data = applyEvent(data, { type: "WorkflowErrorEvent", fatalErrors: [fatal("op2", "second")] });
    expect(data.errors.map(e => e.message)).toEqual(["second"]);
  });

  it("keeps console lines per operator and caps each operator at 500, dropping the oldest", () => {
    const batch = Array.from({ length: CONSOLE_CAP_PER_OPERATOR + 10 }, (_, i) => msg(i));
    let data = run([{ type: "ConsoleUpdateEvent", operatorId: "op1", messages: batch.slice(0, 300) }]);
    data = applyEvent(data, { type: "ConsoleUpdateEvent", operatorId: "op1", messages: batch.slice(300) });
    data = applyEvent(data, { type: "ConsoleUpdateEvent", operatorId: "op2", messages: [msg(0)] });

    expect(data.console.op1).toHaveLength(CONSOLE_CAP_PER_OPERATOR);
    expect(data.console.op1?.[0]?.message).toBe("line 10");
    expect(data.console.op1?.at(-1)?.message).toBe(`line ${CONSOLE_CAP_PER_OPERATOR + 9}`);
    expect(data.console.op2).toHaveLength(1);
  });

  it("stores the execution duration and running flag", () => {
    const data = run([{ type: "ExecutionDurationUpdateEvent", duration: 4_200, isRunning: true }]);
    expect(data.duration).toEqual({ ms: 4_200, isRunning: true });
  });

  it("stores the worker count", () => {
    const data = run([{ type: "ClusterStatusUpdateEvent", numWorkers: 4 }]);
    expect(data.numWorkers).toBe(4);
  });

  it("does not mutate the previous data", () => {
    const before = initialExecutionData();
    const snapshot = JSON.stringify(before);
    run(
      [
        { type: "WorkflowErrorEvent", fatalErrors: [fatal("op1")] },
        { type: "ConsoleUpdateEvent", operatorId: "op1", messages: [msg(1)] },
        { type: "WorkflowStateEvent", state: "Running" },
      ],
      before,
    );
    expect(JSON.stringify(before)).toBe(snapshot);
  });
});

describe("resetForRun", () => {
  it("clears results, stats, errors, console and timing but keeps the connection and worker count", () => {
    let data = initialExecutionData();
    data = { ...data, connection: "connected", numWorkers: 3 };
    data = run(
      [
        {
          type: "OperatorStatisticsUpdateEvent",
          operatorStatistics: {
            op1: { operatorState: "Completed", aggregatedInputRowCount: 1, aggregatedOutputRowCount: 1 },
          },
        },
        {
          type: "WebResultUpdateEvent",
          executionId: 4,
          updates: { op1: { mode: { type: "PaginationMode" }, totalNumTuples: 1, dirtyPageIndices: [1] } },
          tableStats: {},
        },
        { type: "WorkflowErrorEvent", fatalErrors: [fatal("op1")] },
        { type: "ConsoleUpdateEvent", operatorId: "op1", messages: [msg(1)] },
        { type: "ExecutionDurationUpdateEvent", duration: 9, isRunning: false },
      ],
      data,
    );

    const reset = resetForRun(data, 1_000);
    expect(reset).toMatchObject({
      connection: "connected",
      numWorkers: 3,
      runInFlight: true,
      executionState: "Initializing",
      startedAt: 1_000,
      operatorStats: {},
      executionId: null,
      resultUpdates: {},
      errors: [],
      console: {},
      duration: { ms: 0, isRunning: false },
    });
  });
});

describe("errorsForOperator", () => {
  it("returns only the errors of one operator, in order", () => {
    const errors = [fatal("a", "1"), fatal("b", "2"), fatal("a", "3")];
    expect(errorsForOperator(errors, "a").map(e => e.message)).toEqual(["1", "3"]);
    expect(errorsForOperator(errors, "zzz")).toEqual([]);
  });
});

describe("createExecutionStore", () => {
  it("starts idle and disconnected", () => {
    const state = createExecutionStore().getState();
    expect(state.connection).toBe("closed");
    expect(state.executionState).toBe("Uninitialized");
    expect(state.runInFlight).toBe(false);
  });

  it("routes dispatched events through the reducer", () => {
    const store = createExecutionStore();
    store.getState().dispatch({ type: "WorkflowStateEvent", state: "Running" });
    expect(store.getState().executionState).toBe("Running");
  });

  it("beginRun clears previous results and marks the run in flight", () => {
    const store = createExecutionStore();
    store.getState().dispatch({ type: "WorkflowErrorEvent", fatalErrors: [fatal("op1")] });
    store.getState().beginRun(5);
    expect(store.getState().errors).toEqual([]);
    expect(store.getState().runInFlight).toBe(true);
    expect(store.getState().startedAt).toBe(5);
  });

  it("cancelRun clears the run flag only while a run is in flight", () => {
    const store = createExecutionStore();
    store.getState().cancelRun();
    expect(store.getState().executionState).toBe("Uninitialized");

    store.getState().beginRun(1);
    store.getState().cancelRun();
    expect(store.getState().runInFlight).toBe(false);
    expect(store.getState().executionState).toBe("Uninitialized");
  });

  it("keeps separate state per store", () => {
    const a = createExecutionStore();
    const b = createExecutionStore();
    a.getState().dispatch({ type: "WorkflowStateEvent", state: "Running" });
    expect(b.getState().executionState).toBe("Uninitialized");
  });
});

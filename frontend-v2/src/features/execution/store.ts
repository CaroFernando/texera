import {
  isExecutionIdle,
  type ConsoleMessage,
  type ExecutionState,
  type OperatorRuntimeStatus,
  type WorkflowFatalError,
  type WsapiEvent,
} from "@texera-v2/protocol";
import { createStore, type StoreApi } from "zustand/vanilla";
import { useStore } from "zustand";
import type { WsapiConnectionStatus } from "./wsapi-client";

/** Console lines kept per operator; older lines are dropped. */
export const CONSOLE_CAP_PER_OPERATOR = 500;

/**
 * What the UI shows for one operator's output. `dirtyPages` and `totalRows` drive paged table results (refetch the
 * pages the engine changed); `snapshot` carries visualization output (SetSnapshot/SetDelta rows) inline.
 */
export interface OperatorResultUpdate {
  totalRows?: number;
  snapshot?: Record<string, unknown>[];
  dirtyPages?: number[];
}

export interface ExecutionData {
  connection: WsapiConnectionStatus;
  executionState: ExecutionState;
  /** True from the moment a run is requested until the engine reports a finished state. */
  runInFlight: boolean;
  operatorStats: Record<string, OperatorRuntimeStatus>;
  /** Execution whose result pages are served by result-service; set by WebResultUpdateEvent. */
  executionId: number | null;
  resultUpdates: Record<string, OperatorResultUpdate>;
  errors: WorkflowFatalError[];
  console: Record<string, ConsoleMessage[]>;
  duration: { ms: number; isRunning: boolean };
  numWorkers: number | null;
  /** Epoch milliseconds when the current run was requested; null before any run. */
  startedAt: number | null;
}

export const initialExecutionData = (): ExecutionData => ({
  connection: "closed",
  executionState: "Uninitialized",
  runInFlight: false,
  operatorStats: {},
  executionId: null,
  resultUpdates: {},
  errors: [],
  console: {},
  duration: { ms: 0, isRunning: false },
  numWorkers: null,
  startedAt: null,
});

/** States after which the engine has stopped working on the run. */
const FINISHED_STATES: ReadonlySet<ExecutionState> = new Set(["Completed", "Failed", "Killed", "Terminated"]);

/** Errors recorded for one operator, in arrival order. */
export function errorsForOperator(errors: WorkflowFatalError[], operatorId: string): WorkflowFatalError[] {
  return errors.filter(e => e.operatorId === operatorId);
}

function applyResultUpdates(
  current: Record<string, OperatorResultUpdate>,
  updates: Extract<WsapiEvent, { type: "WebResultUpdateEvent" }>["updates"],
): Record<string, OperatorResultUpdate> {
  const next = { ...current };
  for (const [operatorId, update] of Object.entries(updates)) {
    if ("totalNumTuples" in update) {
      next[operatorId] = { totalRows: update.totalNumTuples, dirtyPages: update.dirtyPageIndices };
    } else if (update.mode.type === "SetSnapshotMode") {
      next[operatorId] = { snapshot: update.table };
    } else {
      const previous = current[operatorId]?.snapshot ?? [];
      next[operatorId] = { snapshot: [...previous, ...update.table] };
    }
  }
  return next;
}

/**
 * Folds one /wsapi event into the execution data. Pure: returns `data` itself for events that change nothing
 * (heartbeats, paginated-result frames, which the UI reads over REST instead).
 */
export function applyEvent(data: ExecutionData, event: WsapiEvent): ExecutionData {
  switch (event.type) {
    case "HeartBeatResponse":
    case "PaginatedResultEvent":
      return data;

    case "WorkflowStateEvent": {
      const finished = FINISHED_STATES.has(event.state);
      // Uninitialized is the state before the engine starts: keep the run flag set until a finished state arrives.
      const runInFlight = finished ? false : data.runInFlight || !isExecutionIdle(event.state);
      return { ...data, executionState: event.state, runInFlight };
    }

    case "OperatorStatisticsUpdateEvent":
      return { ...data, operatorStats: { ...data.operatorStats, ...event.operatorStatistics } };

    case "WebResultUpdateEvent":
      return {
        ...data,
        executionId: event.executionId,
        resultUpdates: applyResultUpdates(data.resultUpdates, event.updates),
      };

    // Like the Angular frontend: a fatal error (compilation or execution) ends the run as Failed, and the engine
    // may send no WorkflowStateEvent after it.
    case "WorkflowErrorEvent":
      return { ...data, executionState: "Failed", runInFlight: false, errors: [...event.fatalErrors] };

    case "ConsoleUpdateEvent": {
      const merged = [...(data.console[event.operatorId] ?? []), ...event.messages];
      const capped = merged.length > CONSOLE_CAP_PER_OPERATOR ? merged.slice(-CONSOLE_CAP_PER_OPERATOR) : merged;
      return { ...data, console: { ...data.console, [event.operatorId]: capped } };
    }

    case "ExecutionDurationUpdateEvent":
      return { ...data, duration: { ms: event.duration, isRunning: event.isRunning } };

    case "ClusterStatusUpdateEvent":
      return { ...data, numWorkers: event.numWorkers };

    // The engine sends more event types than v2 uses (WorkerAssignmentUpdateEvent, RegionUpdateEvent, …): ignore them.
    default:
      return data;
  }
}

/** Data for a new run: results, stats, errors, console and timing are cleared; the connection is kept. */
export function resetForRun(data: ExecutionData, startedAt: number): ExecutionData {
  return {
    ...initialExecutionData(),
    connection: data.connection,
    numWorkers: data.numWorkers,
    runInFlight: true,
    executionState: "Initializing",
    startedAt,
  };
}

export interface ExecutionStore extends ExecutionData {
  dispatch(event: WsapiEvent): void;
  setConnection(status: WsapiConnectionStatus): void;
  /** Clears previous results and marks a run as requested. Call right before sending the execute request. */
  beginRun(startedAt?: number): void;
  /** Clears the run flag after a send that never reached the engine. */
  cancelRun(): void;
}

/** One execution store; a hook keeps one per workflow so each canvas has its own run state. */
export function createExecutionStore(initial: Partial<ExecutionData> = {}): StoreApi<ExecutionStore> {
  return createStore<ExecutionStore>()((set, get) => ({
    ...initialExecutionData(),
    ...initial,
    dispatch: event => set(state => applyEvent(state, event)),
    setConnection: connection => set({ connection }),
    beginRun: (startedAt = Date.now()) => set(state => resetForRun(state, startedAt)),
    cancelRun: () => {
      if (get().runInFlight) set({ runInFlight: false, executionState: "Uninitialized" });
    },
  }));
}

/** Subscribes a component to a slice of an execution store. */
export function useExecutionStore<T>(store: StoreApi<ExecutionStore>, selector: (state: ExecutionStore) => T): T {
  return useStore(store, selector);
}

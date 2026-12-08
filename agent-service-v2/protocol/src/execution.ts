/**
 * Workflow execution contracts (spec 06, milestone M2 + agent runs).
 *
 * - `toLogicalPlan` ports the Angular frontend's ExecuteWorkflowService.getLogicalPlanRequest + WorkflowGraph.getSubDAG
 *   (frontend/src/app/workspace/service/execute-workflow/execute-workflow.service.ts), so human runs (frontend, /wsapi)
 *   and agent runs (agent-service-v2, sync endpoint) send the engine the same plan.
 * - The /wsapi message types mirror frontend/src/app/workspace/types/workflow-websocket.interface.ts (subset used by v2).
 */
import { z } from "zod";
import type { OperatorLink, OperatorPredicate } from "./graph";
import type { WorkflowContent, WorkflowSettings } from "./workflow";

/* ------------------------------------------------------------ logical plan ------------------------------------------------------------ */

export interface PortIdentity {
  id: number;
  internal: boolean;
}

export interface LogicalLink {
  fromOpId: string;
  fromPortId: PortIdentity;
  toOpId: string;
  toPortId: PortIdentity;
}

/** operatorProperties spread at the top level, plus id, type and ports (Texera's LogicalOperator). */
export type LogicalOperator = {
  operatorID: string;
  operatorType: string;
  [property: string]: unknown;
};

export interface LogicalPlan {
  operators: LogicalOperator[];
  links: LogicalLink[];
  opsToViewResult: string[];
  opsToReuseResult: string[];
}

const linkEnabled = (link: OperatorLink, disabled: Set<string>) =>
  !disabled.has(link.source.operatorID) && !disabled.has(link.target.operatorID);

/**
 * The plan for running the workflow (or only what `targetOperatorId` needs). Disabled operators and links touching
 * them are left out; the walk starts from every operator without enabled outgoing links (or from the target) and
 * follows enabled links upstream, exactly like the Angular frontend.
 */
export function toLogicalPlan(content: WorkflowContent, targetOperatorId?: string): LogicalPlan {
  const byId = new Map(content.operators.map(o => [o.operatorID, o]));
  const disabled = new Set(content.operators.filter(o => o.isDisabled).map(o => o.operatorID));
  const enabledLinks = content.links.filter(l => linkEnabled(l, disabled));

  const visited = new Set<string>();
  const ops: OperatorPredicate[] = [];
  const links: OperatorLink[] = [];
  const dfs = (id: string) => {
    if (visited.has(id)) return;
    visited.add(id);
    const op = byId.get(id);
    if (!op || op.isDisabled) return;
    ops.push(op);
    for (const link of enabledLinks.filter(l => l.target.operatorID === id)) {
      links.push(link);
      dfs(link.source.operatorID);
    }
  };
  if (targetOperatorId !== undefined) dfs(targetOperatorId);
  else {
    for (const op of content.operators) {
      if (!enabledLinks.some(l => l.source.operatorID === op.operatorID)) dfs(op.operatorID);
    }
  }

  const portIndex = (opId: string, portId: string, side: "in" | "out") => {
    const op = byId.get(opId);
    const ports = side === "in" ? op?.inputPorts : op?.outputPorts;
    return ports ? ports.findIndex(p => p.portID === portId) : -1;
  };
  const ids = new Set(ops.map(o => o.operatorID));
  return {
    operators: ops.map(op => ({
      ...op.operatorProperties,
      operatorID: op.operatorID,
      operatorType: op.operatorType,
      inputPorts: op.inputPorts,
      outputPorts: op.outputPorts,
    })),
    links: links.map(l => ({
      fromOpId: l.source.operatorID,
      fromPortId: { id: portIndex(l.source.operatorID, l.source.portID, "out"), internal: false },
      toOpId: l.target.operatorID,
      toPortId: { id: portIndex(l.target.operatorID, l.target.portID, "in"), internal: false },
    })),
    opsToViewResult: content.operators.filter(o => o.viewResult && ids.has(o.operatorID)).map(o => o.operatorID),
    opsToReuseResult: content.operators.filter(o => o.markedForReuse && ids.has(o.operatorID)).map(o => o.operatorID),
  };
}

/** Operators with no enabled outgoing link (where results usually are). */
export function terminalOperatorIds(content: WorkflowContent): string[] {
  const disabled = new Set(content.operators.filter(o => o.isDisabled).map(o => o.operatorID));
  const enabledLinks = content.links.filter(l => linkEnabled(l, disabled));
  return content.operators
    .filter(o => !o.isDisabled && !enabledLinks.some(l => l.source.operatorID === o.operatorID))
    .map(o => o.operatorID);
}

/* ------------------------------------------------------------ execution state ------------------------------------------------------------ */

export const EXECUTION_STATES = [
  "Uninitialized",
  "Initializing",
  "Running",
  "Pausing",
  "Paused",
  "Resuming",
  "Recovering",
  "Completed",
  "Terminated",
  "Failed",
  "Killed",
] as const;
export type ExecutionState = (typeof EXECUTION_STATES)[number];

/** States in which no execution is in flight (a new run may start). */
export const isExecutionIdle = (s: ExecutionState) =>
  s === "Uninitialized" || s === "Failed" || s === "Killed" || s === "Completed" || s === "Terminated";

export type OperatorState =
  | "Uninitialized"
  | "Initializing"
  | "Ready"
  | "Running"
  | "Pausing"
  | "Paused"
  | "Resuming"
  | "Completed"
  | "Recovering";

export interface OperatorRuntimeStatus {
  operatorState: OperatorState;
  aggregatedInputRowCount: number;
  aggregatedOutputRowCount: number;
  inputPortMetrics?: Record<string, number>;
  outputPortMetrics?: Record<string, number>;
  numWorkers?: number;
  reusedFromCache?: boolean;
}

export interface WorkflowFatalError {
  message: string;
  details: string;
  operatorId: string;
  workerId: string;
  type: { name: string };
  timestamp: { nanos: number; seconds: number };
}

export interface ConsoleMessage {
  workerId: string;
  timestamp: { nanos: number; seconds: number };
  msgType: { name: string } | string;
  source: string;
  title: string;
  message: string;
}

/* ------------------------------------------------------------ /wsapi ------------------------------------------------------------ */

/** ws(s)://<host>/wsapi/workflow-websocket?wid=&uid=&cuid=&access-token= (served by the computing unit, :8085). */
export const WSAPI_PATH = "/wsapi/workflow-websocket";
export const WSAPI_HEARTBEAT_MS = 10_000;

export interface WorkflowExecuteRequest {
  executionName: string;
  engineVersion: string;
  logicalPlan: LogicalPlan;
  workflowSettings: WorkflowSettings;
  emailNotificationEnabled: boolean;
  computingUnitId: number;
  warehouseId?: number;
}

export interface ResultPaginationRequest {
  requestID: string;
  operatorID: string;
  pageIndex: number;
  pageSize: number;
  portIndex?: number;
}

export type WsapiRequest =
  | { type: "HeartBeatRequest" }
  | ({ type: "WorkflowExecuteRequest" } & WorkflowExecuteRequest)
  | { type: "WorkflowKillRequest" }
  | { type: "WorkflowPauseRequest" }
  | { type: "WorkflowResumeRequest" }
  | ({ type: "ResultPaginationRequest" } & ResultPaginationRequest);

export type WebResultUpdate =
  | { mode: { type: "PaginationMode" }; totalNumTuples: number; dirtyPageIndices: number[] }
  | { mode: { type: "SetSnapshotMode" | "SetDeltaMode" }; table: Record<string, unknown>[] };

export interface SchemaAttribute {
  attributeName: string;
  attributeType: string;
}

export type WsapiEvent =
  | { type: "HeartBeatResponse" }
  | { type: "WorkflowStateEvent"; state: ExecutionState }
  | { type: "OperatorStatisticsUpdateEvent"; operatorStatistics: Record<string, OperatorRuntimeStatus> }
  | {
      type: "WebResultUpdateEvent";
      /** The execution these updates belong to; result-service serves its pages by this id. */
      executionId: number;
      updates: Record<string, WebResultUpdate>;
      tableStats: Record<string, Record<string, Record<string, number>>>;
    }
  | { type: "WorkflowErrorEvent"; fatalErrors: WorkflowFatalError[] }
  | { type: "ConsoleUpdateEvent"; operatorId: string; messages: ConsoleMessage[] }
  | { type: "ExecutionDurationUpdateEvent"; duration: number; isRunning: boolean }
  | { type: "ClusterStatusUpdateEvent"; numWorkers: number }
  | {
      type: "PaginatedResultEvent";
      requestID: string;
      operatorID: string;
      pageIndex: number;
      table: Record<string, unknown>[];
      schema: SchemaAttribute[];
      portIndex: number;
      totalTuples: number;
    };

/** Engine version sent with WorkflowExecuteRequest (the Angular app sends its build number; any string works locally). */
export const ENGINE_VERSION = "texera-v2";

/* ------------------------------------------------------------ result-service (:9102, /api/results) ------------------------------------------------------------ */

/** GET /api/results/workflows/:wid/latest-execution → { eid } (404 if none). */
export interface LatestExecution {
  eid: number;
}
/** GET /api/results/executions/:eid → PortResult[] */
export interface PortResult {
  operatorId: string;
  portIndex: number;
  /** "table" | "visualization" (literal of the output mode), may be absent */
  outputMode?: string | null;
  rowCount: number;
}
/** GET /api/results/executions/:eid/operators/:operatorId/pages?port=&pageIndex=(1-based)&pageSize= */
export interface ResultPage {
  table: Record<string, unknown>[];
  schema: SchemaAttribute[];
  rowCount: number;
}

/* ------------------------------------------------------------ computing units (:8888, /api/computing-unit) ------------------------------------------------------------ */

export interface ComputingUnit {
  cuid: number;
  uid: number;
  name: string;
  creationTime: number;
  type: "local" | "kubernetes";
  uri: string;
}
/** GET /api/computing-unit → DashboardComputingUnit[] */
export interface DashboardComputingUnit {
  computingUnit: ComputingUnit;
  status: "Running" | "Pending" | "Failed" | "Unknown" | "Terminating";
  isOwner: boolean;
  accessPrivilege: "READ" | "WRITE" | "NONE";
  ownerName: string;
}

/* ------------------------------------------------------------ agent runs (headless) ------------------------------------------------------------ */

/**
 * Agent runs use the computing unit's sync endpoint POST /api/execution/:wid/:cuid/run (SyncExecutionResource, :8085)
 * as the requesting user. They run in a background job, never inside the LLM call; when one ends, the agent gets a
 * follow-up turn and posts a report.
 */
export const AgentRunStatusSchema = z.enum([
  "pending_approval",
  "queued",
  "running",
  "completed",
  "failed",
  "timed_out",
  "cancelled",
  "denied",
]);
export type AgentRunStatus = z.infer<typeof AgentRunStatusSchema>;
export const isRunOpen = (s: AgentRunStatus) => s === "pending_approval" || s === "queued" || s === "running";

export const RunOperatorSummarySchema = z.object({
  state: z.string(),
  inputTuples: z.number(),
  outputTuples: z.number(),
  totalRowCount: z.number().nullable(),
  error: z.string().nullable(),
  /** "table" | "visualization" */
  resultMode: z.string().nullable(),
  warnings: z.array(z.string()),
});
export type RunOperatorSummary = z.infer<typeof RunOperatorSummarySchema>;

export const AgentRunSchema = z.object({
  id: z.string(),
  wid: z.number().int(),
  chatId: z.string(),
  /** The agent reply that asked for (or announced) the run; shows the run card. */
  messageId: z.string().nullable(),
  turnId: z.string(),
  number: z.number().int(),
  agent: z.object({ handle: z.string(), name: z.string() }),
  requestedBy: z.object({ uid: z.number().int(), name: z.string() }),
  /** Why the agent wants to run it, in plain words. */
  reason: z.string(),
  cuid: z.number().int(),
  /** Operators whose results the run collects (empty = all terminal operators). */
  targetOperatorIds: z.array(z.string()),
  status: AgentRunStatusSchema,
  /** Per operator, once the run has ended (no full results here). */
  operators: z.record(z.string(), RunOperatorSummarySchema),
  errors: z.array(z.string()),
  decidedBy: z.object({ uid: z.number().int(), name: z.string() }).nullable(),
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  endedAt: z.string().nullable(),
});
export type AgentRun = z.infer<typeof AgentRunSchema>;

/**
 * GET  /api/v2/workflows/:wid/runs             → AgentRun[] (newest first, 20)
 * GET  /api/v2/runs/:id                        → AgentRun
 * GET  /api/v2/runs/:id/result?operatorId=     → { operatorId, resultMode, rows: object[], totalRowCount, truncated }
 * POST /api/v2/runs/:id/approve | deny | cancel → AgentRun (approve/deny: writers; 409 when not pending)
 */
export const RunResultSchema = z.object({
  operatorId: z.string(),
  resultMode: z.string().nullable(),
  rows: z.array(z.record(z.string(), z.unknown())),
  totalRowCount: z.number().nullable(),
  truncated: z.boolean(),
});
export type RunResult = z.infer<typeof RunResultSchema>;

/** Frames on workflow:<wid> (and the agent reply's chat topic carries message.updated as usual). */
export type RunFrame = { type: "run.created" | "run.updated"; topic: string; run: AgentRun };

import type { DashboardComputingUnit, LogicalPlan, RunOperatorSummary } from "@texera-v2/protocol";
import type { StoredRunResult } from "./repo";

/** Result limits sent with every run (the engine caps them again at 100000 / 20000). */
export const MAX_OPERATOR_RESULT_CHARS = 20000;
export const MAX_OPERATOR_RESULT_CELL_CHARS = 500;
/** Extra time the client waits beyond the engine's own timeout before giving up on the HTTP call. */
const CLIENT_GRACE_SECONDS = 30;

export interface RunExecutionInput {
  wid: number;
  cuid: number;
  /** Warehouse the run writes into; sent only when the deployment requires one. */
  warehouseId?: number;
  executionName: string;
  logicalPlan: LogicalPlan;
  targetOperatorIds: string[];
  timeoutSeconds: number;
}

export interface RunOutcome {
  status: "completed" | "failed" | "timed_out";
  operators: Record<string, RunOperatorSummary>;
  results: Record<string, StoredRunResult>;
  errors: string[];
}

export interface RunExecutor {
  /** Runs the plan on the computing unit as the token's user. Never throws for run failures: they are outcomes. */
  execute(input: RunExecutionInput, token: string, signal?: AbortSignal): Promise<RunOutcome>;
}

/** Shape of SyncExecutionResult (amber SyncExecutionResource.scala). */
interface WireOperatorInfo {
  state: string;
  inputTuples: number;
  outputTuples: number;
  resultMode?: string | null;
  result?: unknown;
  totalRowCount?: number | null;
  truncated?: boolean | null;
  error?: string | null;
  warnings?: string[] | null;
}
interface WireSyncResult {
  success: boolean;
  state: string;
  operators?: Record<string, WireOperatorInfo>;
  compilationErrors?: Record<string, string> | null;
  errors?: string[] | null;
}

/** Maps the engine's answer to the outcome the run stores. A timeout is recognised by its "Timeout" message. */
export function mapSyncResult(body: WireSyncResult): RunOutcome {
  const errors = [
    ...Object.entries(body.compilationErrors ?? {}).map(([opId, msg]) => `${opId}: ${msg}`),
    ...(body.errors ?? []),
  ];
  const timedOut = errors.some(e => /timeout/i.test(e));
  const status: RunOutcome["status"] = body.success ? "completed" : timedOut ? "timed_out" : "failed";
  const operators: Record<string, RunOperatorSummary> = {};
  const results: Record<string, StoredRunResult> = {};
  for (const [opId, info] of Object.entries(body.operators ?? {})) {
    operators[opId] = {
      state: info.state,
      inputTuples: info.inputTuples,
      outputTuples: info.outputTuples,
      totalRowCount: info.totalRowCount ?? null,
      error: info.error ?? null,
      resultMode: info.resultMode ?? null,
      warnings: info.warnings ?? [],
    };
    if (info.resultMode) {
      results[opId] = {
        resultMode: info.resultMode,
        rows: Array.isArray(info.result) ? (info.result as Record<string, unknown>[]) : [],
        totalRowCount: info.totalRowCount ?? null,
        truncated: info.truncated ?? false,
      };
    }
  }
  return { status, operators, results, errors };
}

const DETAIL_CHARS = 300;

/**
 * The engine's own message (JSON "message", else the first "errors" entry), clipped to 300 characters and with the
 * caller's token removed. Empty when the body has nothing usable.
 */
export async function errorDetail(res: Response, token: string): Promise<string> {
  const text = await res.text().catch(() => "");
  let message = text;
  try {
    const body = JSON.parse(text) as { message?: unknown; errors?: unknown };
    if (typeof body.message === "string") message = body.message;
    else if (Array.isArray(body.errors) && typeof body.errors[0] === "string") message = body.errors[0];
  } catch {
    // not JSON: the raw text is the detail
  }
  const clean = (token ? message.split(token).join("[redacted]") : message).replace(/\s+/g, " ").trim();
  return clean ? `: ${clean.slice(0, DETAIL_CHARS)}` : "";
}

const failed = (message: string): RunOutcome => ({ status: "failed", operators: {}, results: {}, errors: [message] });

/**
 * POST {endpoint}/api/execution/:wid/:cuid/run as the requesting user. "{cuid}" in the endpoint is replaced per unit.
 * Error messages never contain the token.
 */
export function createRunExecutor(opts: { endpoint: string; fetchImpl?: typeof fetch }): RunExecutor {
  const fetchImpl = opts.fetchImpl ?? fetch;
  return {
    async execute(input, token, signal) {
      const host = opts.endpoint.includes("{cuid}")
        ? opts.endpoint.replace("{cuid}", String(input.cuid))
        : opts.endpoint;
      const url = `${host.replace(/\/+$/, "")}/api/execution/${input.wid}/${input.cuid}/run`;

      // Our own deadline: the engine enforces timeoutSeconds; this only stops a hung connection.
      const deadline = new AbortController();
      const timer = setTimeout(() => deadline.abort(), (input.timeoutSeconds + CLIENT_GRACE_SECONDS) * 1000);
      const signals = signal ? [signal, deadline.signal] : [deadline.signal];
      try {
        const res = await fetchImpl(url, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            executionName: input.executionName,
            logicalPlan: input.logicalPlan,
            targetOperatorIds: input.targetOperatorIds,
            timeoutSeconds: input.timeoutSeconds,
            maxOperatorResultCharLimit: MAX_OPERATOR_RESULT_CHARS,
            maxOperatorResultCellCharLimit: MAX_OPERATOR_RESULT_CELL_CHARS,
            ...(input.warehouseId !== undefined ? { warehouseId: input.warehouseId } : {}),
          }),
          signal: AbortSignal.any(signals),
        });
        // 401: the approver's login token expired while the run waited.
        if (res.status === 401) return failed("The approval expired; please approve again");
        if (!res.ok) return failed(`The computing unit answered HTTP ${res.status}${await errorDetail(res, token)}`);
        return mapSyncResult((await res.json()) as WireSyncResult);
      } catch (err) {
        if (signal?.aborted) return failed("Cancelled");
        if (deadline.signal.aborted) {
          return {
            status: "timed_out",
            operators: {},
            results: {},
            errors: [`Timeout after ${input.timeoutSeconds} seconds`],
          };
        }
        const name = err instanceof Error ? err.name : "error";
        return failed(`The computing unit could not be reached (${name})`);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/* ------------------------------------------------------------ computing units ------------------------------------------------------------ */

export type CuResolver = (token: string, requested?: number) => Promise<number | null>;
/** Ids of the computing units running for this user, the user's own first. Empty when unknown. */
export type CuLister = (token: string) => Promise<number[]>;

/** The user's running computing units, the user's own first. Any failure lists nothing. */
export function createCuLister(opts: { endpoint: string; fetchImpl?: typeof fetch }): CuLister {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const base = opts.endpoint.replace(/\/+$/, "");
  return async token => {
    try {
      const res = await fetchImpl(`${base}/api/computing-unit`, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) return [];
      const units = (await res.json()) as DashboardComputingUnit[];
      const running = units.filter(u => u.status === "Running");
      return [...running.filter(u => u.isOwner), ...running.filter(u => !u.isOwner)].map(u => u.computingUnit.cuid);
    } catch {
      return [];
    }
  };
}

/** The requested unit when given; else the user's first running unit (see createCuLister). Null when none. */
export function createCuResolver(opts: { endpoint: string; fetchImpl?: typeof fetch }): CuResolver {
  const list = createCuLister(opts);
  return async (token, requested) => {
    if (requested !== undefined) return requested;
    return (await list(token))[0] ?? null;
  };
}

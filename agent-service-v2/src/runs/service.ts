import {
  collabRoomName,
  toLogicalPlan,
  workflowTopic,
  type AgentRun,
  type AutonomySettings,
  type LogicalPlan,
  type RunResult,
  type SessionUser,
  type WorkflowContent,
  type RunFrame,
} from "@texera-v2/protocol";
import type { Logger } from "pino";
import type { EventHub } from "../events/hub";
import type { TexeraClient } from "../texera/client";
import { TexeraError, type TexeraAccessClient } from "../texera/client";
import type { ProposalChatPort } from "../chat/system";
import { logger as defaultLogger } from "../logger";
import type { RunEndedHandler, RunPort, RunRequestInput, RunRequestResult } from "./port";
import type { CuLister, CuResolver, RunExecutor } from "./executor";
import type { CollabState } from "../collab/server";
import type { WarehouseResolver } from "./warehouse";

/** Shown to the user when the deployment requires a warehouse and the caller has none. */
export const NO_WAREHOUSE_MESSAGE = "No warehouse: create one in Texera before running";
import type { RunRecord, RunRepo } from "./repo";

/** Agent run timeout when none is configured (AGENT_RUN_TIMEOUT_SECONDS). */
export const DEFAULT_RUN_TIMEOUT_SECONDS = 300;

/**
 * Results (rows per operator) are kept for this long after a run ends; they are only for the results panel and the
 * report. The run row itself (status, summaries, errors) is kept.
 */
export const RESULT_RETENTION_DAYS = 7;

/** An error the HTTP layer maps to a status code. `body` is merged into the JSON error. */
export class RunError extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 409 | 502,
    message: string,
    readonly body: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "RunError";
  }
}

export interface RunServiceDeps {
  repo: RunRepo;
  executor: RunExecutor;
  cu: CuResolver;
  /** Effective autonomy settings of a workflow (defaults when never set). */
  settings(wid: number): Promise<AutonomySettings>;
  texera: Pick<TexeraClient, "getWorkflow"> & Pick<TexeraAccessClient, "getOwnerName">;
  /** Live room state: a loaded workflow's current content is preferred over Texera's copy at approval time. */
  collabState?: Pick<CollabState, "rooms">;
  /** Computing units the user may run on now. At approval the stored unit must be among them, else the first is used. */
  usableCuids?: CuLister;
  /** Warehouse status of the running user (see createWarehouseResolver). Omit when the deployment has none. */
  warehouse?: WarehouseResolver;
  chat: Pick<ProposalChatPort, "postSystem" | "attachRun">;
  hub: EventHub;
  timeoutSeconds?: number;
  now?: () => Date;
  logger?: Pick<Logger, "error" | "warn">;
}

export interface RunService extends RunPort {
  approve(user: SessionUser, token: string, runId: string): Promise<AgentRun>;
  deny(user: SessionUser, token: string, runId: string): Promise<AgentRun>;
  cancel(user: SessionUser, token: string, runId: string): Promise<AgentRun>;
  get(user: SessionUser, token: string, runId: string): Promise<AgentRun>;
  list(user: SessionUser, token: string, wid: number): Promise<AgentRun[]>;
  result(user: SessionUser, token: string, runId: string, operatorId: string): Promise<RunResult>;
  /** Marks runs that were queued or running when the service stopped as failed ("interrupted"). */
  sweepInterrupted(): Promise<number>;
  /** Clears stored result rows of runs that ended more than RESULT_RETENTION_DAYS ago. Returns how many runs changed. */
  purgeOldResults(): Promise<number>;
  /** Resolves when no run is queued or running. For tests and shutdown. */
  idle(): Promise<void>;
}

const toDto = (r: RunRecord): AgentRun => ({
  id: r.id,
  wid: r.wid,
  chatId: r.chatId,
  messageId: r.messageId,
  turnId: r.turnId,
  number: r.number,
  agent: r.agent,
  requestedBy: r.requestedBy,
  reason: r.reason,
  cuid: r.cuid,
  targetOperatorIds: r.targetOperatorIds,
  status: r.status,
  operators: r.operators,
  errors: r.errors,
  decidedBy: r.decidedBy,
  createdAt: r.createdAt,
  startedAt: r.startedAt,
  endedAt: r.endedAt,
});

/** Operators with no outgoing link in the plan (where results are). */
function terminalsOf(plan: LogicalPlan): string[] {
  const sources = new Set(plan.links.map(l => l.fromOpId));
  return plan.operators.map(o => o.operatorID).filter(id => !sources.has(id));
}

export function createRunService(deps: RunServiceDeps): RunService {
  const { repo, executor, hub, chat } = deps;
  let service: RunService;
  const now = deps.now ?? (() => new Date());
  const log = deps.logger ?? defaultLogger;
  const timeoutSeconds = deps.timeoutSeconds ?? DEFAULT_RUN_TIMEOUT_SECONDS;
  const handlers: RunEndedHandler[] = [];

  /** Tokens of runs that are queued or running. Never stored: a restart fails those runs. */
  const tokens = new Map<string, string>();
  const controllers = new Map<string, AbortController>();
  const cancelRequested = new Set<string>();
  const queues = new Map<string, Promise<void>>();

  const publish = (wid: number, frame: RunFrame) => hub.publish(workflowTopic(wid), frame);

  /** Publishes run.updated and refreshes the card on the agent reply. */
  async function announce(run: RunRecord) {
    publish(run.wid, { type: "run.updated", topic: workflowTopic(run.wid), run: toDto(run) });
    if (run.messageId) {
      try {
        await chat.attachRun(run.messageId, run.id);
      } catch (err) {
        log.error({ err, runId: run.id }, "could not refresh the run card");
      }
    }
  }

  async function mustGet(id: string): Promise<RunRecord> {
    const run = await repo.getRun(id);
    if (!run) throw new RunError(404, "Run not found");
    return run;
  }

  /** Texera decides access: 401/403 → 403, 404 → 404, anything else → 502. Returns Texera's read-only view and copy. */
  async function access(token: string, wid: number): Promise<{ readonly: boolean; content: WorkflowContent }> {
    try {
      const wf = await deps.texera.getWorkflow(wid, token);
      return { readonly: wf.readonly, content: wf.content };
    } catch (err) {
      if (err instanceof TexeraError) {
        if (err.status === 401 || err.status === 403) throw new RunError(403, "No access to this workflow");
        if (err.status === 404) throw new RunError(404, "Workflow not found");
        throw new RunError(502, `Texera could not answer: ${err.message}`);
      }
      throw err;
    }
  }

  async function writable(token: string, wid: number) {
    const { readonly } = await access(token, wid);
    if (readonly) throw new RunError(403, "You have read-only access to this workflow");
  }

  async function canWrite(token: string, wid: number): Promise<boolean> {
    return access(token, wid).then(
      a => !a.readonly,
      () => false,
    );
  }

  /** Like proposals: with the "requester" setting only the requester or the workflow owner may decide (owner by name). */
  async function assertApprover(user: SessionUser, run: RunRecord, token: string) {
    const policy = (await deps.settings(run.wid)).proposalApprover;
    if (policy !== "requester" || user.uid === run.requestedBy.uid) return;
    const owner = await deps.texera.getOwnerName(run.wid, token).catch(() => null);
    if (owner !== null && owner === user.name) return;
    throw new RunError(
      403,
      "Only the requester or the workflow owner can decide this run (workflow setting: requester)",
    );
  }

  /** Ends a run: stores the status, then tells the agent (for finished runs, not cancelled ones). */
  /**
   * Stores the end of a run, then tells the agent for finished runs. If the write fails, the status alone is retried so
   * the run never stays "running" because of a database error.
   */
  async function finish(run: RunRecord, status: AgentRun["status"], extra: Parameters<typeof repo.updateRun>[1]) {
    const token = tokens.get(run.id);
    let ended: RunRecord;
    try {
      ended = await repo.updateRun(run.id, { ...extra, status, endedAt: now() });
    } catch (err) {
      log.error({ err, runId: run.id }, "could not store the run's end; retrying the status only");
      try {
        ended = await repo.updateRun(run.id, { status, endedAt: now() });
      } catch (retryErr) {
        log.error({ err: retryErr, runId: run.id }, "could not store the run's status");
        tokens.delete(run.id);
        controllers.delete(run.id);
        cancelRequested.delete(run.id);
        return run;
      }
    }
    tokens.delete(run.id);
    controllers.delete(run.id);
    cancelRequested.delete(run.id);
    await announce(ended);
    if (token !== undefined && (status === "completed" || status === "failed" || status === "timed_out")) {
      for (const handler of handlers) {
        try {
          handler(toDto(ended), { threadRootId: ended.threadRootId, token });
        } catch (err) {
          log.error({ err, runId: run.id }, "onRunEnded handler failed");
        }
      }
    }
    return ended;
  }

  /** Runs one queued run to its end. Called from the per-workflow queue. */
  async function execute(runId: string): Promise<void> {
    const queued = await repo.getRun(runId);
    if (!queued || queued.status !== "queued") return;
    const token = tokens.get(runId);
    if (!token) {
      await finish(queued, "failed", { errors: ["interrupted: no credentials to run with"] });
      return;
    }
    // The deployment may require a warehouse for every run; the run uses the caller's first one.
    let warehouseId: number | undefined;
    if (deps.warehouse) {
      let status: Awaited<ReturnType<WarehouseResolver>>;
      try {
        status = await deps.warehouse(token);
      } catch (err) {
        log.error({ err, runId }, "could not read the warehouse status");
        await finish(queued, "failed", { errors: ["The warehouse status could not be read; try again"] });
        return;
      }
      if (status.enabled) {
        if (status.whid === null) {
          await finish(queued, "failed", { errors: [NO_WAREHOUSE_MESSAGE] });
          return;
        }
        warehouseId = status.whid;
      }
    }

    const controller = new AbortController();
    controllers.set(runId, controller);
    const running = await repo.updateRun(runId, { status: "running", startedAt: now() });
    await announce(running);

    const targets = running.targetOperatorIds.length ? running.targetOperatorIds : terminalsOf(running.logicalPlan);
    let outcome: Awaited<ReturnType<RunExecutor["execute"]>>;
    try {
      outcome = await executor.execute(
        {
          wid: running.wid,
          cuid: running.cuid,
          executionName: `Texera agent run #${running.number}`,
          logicalPlan: running.logicalPlan,
          targetOperatorIds: targets,
          timeoutSeconds,
          warehouseId,
        },
        token,
        controller.signal,
      );
    } catch (err) {
      log.error({ err, runId }, "run executor failed");
      outcome = { status: "failed", operators: {}, results: {}, errors: ["The run crashed; see the service log"] };
    }

    if (cancelRequested.has(runId)) {
      await finish(running, "cancelled", { errors: ["Cancelled"] });
      return;
    }
    await finish(running, outcome.status, {
      operators: outcome.operators,
      errors: outcome.errors,
      results: outcome.results,
    });
  }

  /** Appends the run to its workflow's queue: one run at a time per workflow. */
  function schedule(wid: number, runId: string) {
    const prev = queues.get(String(wid)) ?? Promise.resolve();
    const next = prev.then(() => execute(runId)).catch(err => log.error({ err, runId }, "run queue failed"));
    queues.set(String(wid), next);
    void next.then(() => {
      if (queues.get(String(wid)) === next) queues.delete(String(wid));
    });
  }

  service = {
    async request(input: RunRequestInput): Promise<RunRequestResult> {
      const settings = await deps.settings(input.wid);
      if (settings.run === "off") {
        return {
          ok: false,
          reason: "run_disabled",
          message: "Running workflows is turned off for this workflow (agent settings: run = off).",
        };
      }
      if (input.content.operators.length === 0) {
        return { ok: false, reason: "empty_workflow", message: "The workflow has no operators to run." };
      }
      const used = await repo.countForTurn(input.turnId);
      if (used >= settings.runMaxPerTurn) {
        return {
          ok: false,
          reason: "too_many_runs",
          message: `This turn already ran ${used} workflow(s); the limit is ${settings.runMaxPerTurn}.`,
        };
      }
      const cuid = await deps.cu(input.token, input.cuid);
      if (cuid === null) {
        return {
          ok: false,
          reason: "no_computing_unit",
          message: "No running computing unit is available. Ask a teammate to pick or start one.",
        };
      }
      // Auto starts only for a writer; read-only requesters always wait for approval.
      const autoStart = settings.run === "auto" && (await canWrite(input.token, input.wid));
      const plan = toLogicalPlan(input.content);
      const created = await repo.insertRun({
        wid: input.wid,
        chatId: input.chatId,
        messageId: input.messageId,
        threadRootId: input.threadRootId,
        turnId: input.turnId,
        agent: input.agent,
        requestedBy: input.requestedBy,
        reason: input.reason,
        cuid,
        targetOperatorIds: input.targetOperatorIds,
        logicalPlan: plan,
        status: autoStart ? "queued" : "pending_approval",
        createdAt: now(),
      });
      if (autoStart) tokens.set(created.id, input.token);
      publish(created.wid, { type: "run.created", topic: workflowTopic(created.wid), run: toDto(created) });
      if (created.messageId) {
        try {
          await chat.attachRun(created.messageId, created.id);
        } catch (err) {
          log.error({ err, runId: created.id }, "could not attach the run card");
        }
      }
      if (autoStart) schedule(created.wid, created.id);
      return { ok: true, run: toDto(created) };
    },

    onRunEnded(handler) {
      handlers.push(handler);
    },

    async approve(user, token, runId) {
      const run = await mustGet(runId);
      const { readonly, content } = await access(token, run.wid);
      if (readonly) throw new RunError(403, "You have read-only access to this workflow");
      await assertApprover(user, run, token);
      if (run.status !== "pending_approval") {
        throw new RunError(409, `Run #${run.number} is ${run.status}`, { run: toDto(run) });
      }
      // The approver's computing unit: the stored one when they can use it, else their first running one.
      let cuid = run.cuid;
      if (deps.usableCuids) {
        const usable = await deps.usableCuids(token).catch(() => [] as number[]);
        if (!usable.includes(run.cuid)) {
          if (usable.length === 0) {
            throw new RunError(409, "No running computing unit for you; start or pick one, then approve again");
          }
          cuid = usable[0];
        }
      }
      // The plan is rebuilt from the workflow as it is now, not as it was when the run was requested.
      const current = deps.collabState?.rooms.get(collabRoomName(run.wid))?.latestContent ?? content;
      const plan = toLogicalPlan(current);
      if (plan.operators.length === 0) throw new RunError(409, "The workflow has no operators to run");
      const present = new Set(plan.operators.map(o => o.operatorID));
      // Only the first decision wins: the transition succeeds only while the run still waits for approval.
      const queued = await repo.transitionStatus(runId, "pending_approval", "queued", {
        decidedBy: { uid: user.uid, name: user.name },
        logicalPlan: plan,
        targetOperatorIds: run.targetOperatorIds.filter(id => present.has(id)),
        cuid,
      });
      if (!queued) {
        const current = await mustGet(runId);
        throw new RunError(409, `Run #${run.number} is ${current.status}`, { run: toDto(current) });
      }
      // The approver's token runs it: they hold write access, and they are the one answerable for it.
      tokens.set(runId, token);
      await announce(queued);
      schedule(run.wid, runId);
      return toDto(queued);
    },

    async deny(user, token, runId) {
      const run = await mustGet(runId);
      await writable(token, run.wid);
      await assertApprover(user, run, token);
      if (run.status !== "pending_approval") {
        throw new RunError(409, `Run #${run.number} is ${run.status}`, { run: toDto(run) });
      }
      const denied = await repo.transitionStatus(runId, "pending_approval", "denied", {
        decidedBy: { uid: user.uid, name: user.name },
        endedAt: now(),
      });
      if (!denied) {
        const current = await mustGet(runId);
        throw new RunError(409, `Run #${run.number} is ${current.status}`, { run: toDto(current) });
      }
      await announce(denied);
      return toDto(denied);
    },

    async cancel(_user, token, runId) {
      const run = await mustGet(runId);
      await writable(token, run.wid);
      if (run.status === "pending_approval" || run.status === "queued") {
        const cancelled = await repo.updateRun(runId, { status: "cancelled", endedAt: now() });
        tokens.delete(runId);
        await announce(cancelled);
        return toDto(cancelled);
      }
      if (run.status === "running") {
        // The computing unit has no endpoint that stops one sync execution (SyncExecutionResource only shuts the
        // engine down at its own timeout or when the call ends). Aborting the HTTP call is the only stop here, so
        // the engine may keep running the plan until its timeout.
        cancelRequested.add(runId);
        controllers.get(runId)?.abort();
        return toDto(run);
      }
      throw new RunError(409, `Run #${run.number} is ${run.status}`, { run: toDto(run) });
    },

    async get(_user, token, runId) {
      const run = await mustGet(runId);
      await access(token, run.wid);
      return toDto(run);
    },

    async list(_user, token, wid) {
      await access(token, wid);
      return (await repo.listForWid(wid)).map(toDto);
    },

    async result(_user, token, runId, operatorId) {
      const run = await mustGet(runId);
      await access(token, run.wid);
      const stored = run.results?.[operatorId];
      if (!stored) throw new RunError(404, "No result for this operator in this run");
      return { operatorId, ...stored };
    },

    async sweepInterrupted() {
      const open = await repo.listByStatus(["queued", "running"]);
      for (const run of open) {
        const failed = await repo.updateRun(run.id, { status: "failed", errors: ["interrupted"], endedAt: now() });
        publish(failed.wid, { type: "run.updated", topic: workflowTopic(failed.wid), run: toDto(failed) });
      }
      // Startup housekeeping: drop result rows past the retention window.
      await service.purgeOldResults();
      return open.length;
    },

    async purgeOldResults() {
      const cutoff = new Date(now().getTime() - RESULT_RETENTION_DAYS * 24 * 60 * 60 * 1000);
      return repo.clearResultsEndedBefore(cutoff);
    },

    async idle() {
      while (queues.size > 0) await Promise.all([...queues.values()]);
    },
  };
  return service;
}

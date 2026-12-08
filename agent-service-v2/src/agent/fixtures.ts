/** Shared test data for the agent specs: a small workflow, a small operator catalog and scripted model streams. */
import { simulateReadableStream } from "ai";
import {
  DEFAULT_AUTONOMY,
  lockedOperatorIds,
  type AutonomySettings,
  type OperatorPredicate,
  type WorkflowContent,
} from "@texera-v2/protocol";
import type { AgentDraftInput } from "./runner";
import type { ProposalPort } from "../proposals/port";

export function operator(id: string, type = "Filter", props: Record<string, unknown> = {}): OperatorPredicate {
  return {
    operatorID: id,
    operatorType: type,
    operatorVersion: "1",
    operatorProperties: props,
    inputPorts: [{ portID: "in0" }],
    outputPorts: [{ portID: "out0" }],
    showAdvanced: false,
    customDisplayName: type,
  };
}

export function workflow(
  ops: OperatorPredicate[] = [operator("op-1", "Filter", { predicate: "a > 1" })],
): WorkflowContent {
  return {
    operators: ops,
    operatorPositions: Object.fromEntries(ops.map((o, i) => [o.operatorID, { x: i * 100, y: 0 }])),
    links: [],
    commentBoxes: [],
    settings: { dataTransferBatchSize: 400, executionMode: "PIPELINED" },
  };
}

export const CATALOG_FIXTURE = {
  operators: [
    {
      operatorType: "Filter",
      operatorVersion: "1",
      jsonSchema: { type: "object", properties: { predicate: { type: "string" } } },
      additionalMetadata: {
        userFriendlyName: "Filter",
        operatorGroupName: "Utility",
        operatorDescription: "Keep rows that match a predicate",
        inputPorts: [{ displayName: "input" }],
        outputPorts: [{ displayName: "output" }],
      },
    },
    {
      operatorType: "PythonUDF",
      operatorVersion: "1",
      jsonSchema: { type: "object", properties: { code: { type: "string" } } },
      additionalMetadata: {
        userFriendlyName: "Python UDF",
        operatorGroupName: "Python",
        operatorDescription: "Run custom Python code on rows",
        inputPorts: [],
        outputPorts: [],
      },
    },
  ],
  groups: [],
};

export const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
};

/** A scripted model step: text deltas, optionally followed by one tool call. */
export interface Step {
  text?: string[];
  toolCall?: { id: string; name: string; input: unknown };
}

/** Stream result for one model call, replaying the scripted parts. */
export function streamFor(step: Step, opts: { chunkDelayInMs?: number } = {}): { stream: ReadableStream<any> } {
  const chunks: unknown[] = [{ type: "stream-start", warnings: [] }];
  if (step.text) {
    chunks.push({ type: "text-start", id: "t1" });
    for (const delta of step.text) chunks.push({ type: "text-delta", id: "t1", delta });
    chunks.push({ type: "text-end", id: "t1" });
  }
  if (step.toolCall) {
    chunks.push({
      type: "tool-call",
      toolCallId: step.toolCall.id,
      toolName: step.toolCall.name,
      input: JSON.stringify(step.toolCall.input),
    });
    chunks.push({ type: "finish", finishReason: { unified: "tool-calls", raw: "tool_calls" }, usage });
  } else {
    chunks.push({ type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage });
  }
  return {
    stream: simulateReadableStream({ chunks, chunkDelayInMs: opts.chunkDelayInMs ?? 0, initialDelayInMs: 0 }),
  };
}

export const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Polls until the predicate holds or the timeout passes. */
export async function waitFor(predicate: () => boolean | Promise<boolean>, timeoutMs = 3000): Promise<void> {
  const started = Date.now();
  while (!(await predicate())) {
    if (Date.now() - started > timeoutMs) throw new Error("waitFor timed out");
    await sleep(5);
  }
}

/**
 * In-memory ProposalPort for the agent specs: autonomy settings, turn locks with holders, and a record of every
 * createFromDraft and releaseTurnLocks call.
 */
export function fakeProposalPort(settings: Partial<AutonomySettings> = {}) {
  const locks = new Map<string, { turnId: string; agentName: string }>();
  const created: AgentDraftInput[] = [];
  const released: string[] = [];
  const port: ProposalPort = {
    async settings() {
      return { ...DEFAULT_AUTONOMY, ...settings };
    },
    async locks(wid) {
      return [...locks].map(([operatorId, held]) => ({
        wid,
        operatorId,
        holder: { kind: "turn" as const, id: held.turnId, agentName: held.agentName },
        acquiredAt: "2026-12-01T00:00:00Z",
        expiresAt: "2026-12-01T00:30:00Z",
      }));
    },
    async acquireTurnLocks(_wid, operatorIds, holder) {
      for (const id of operatorIds) {
        const held = locks.get(id);
        if (held && held.turnId !== holder.turnId) {
          return { ok: false, operatorId: id, heldBy: { kind: "turn", id: held.turnId, agentName: held.agentName } };
        }
      }
      for (const id of operatorIds) locks.set(id, { turnId: holder.turnId, agentName: holder.agentName });
      return { ok: true };
    },
    async releaseTurnLocks(_wid, turnId) {
      for (const [id, held] of locks) if (held.turnId === turnId) locks.delete(id);
      released.push(turnId);
    },
    async createFromDraft(input) {
      created.push(input as AgentDraftInput);
      for (const id of lockedOperatorIds(input.draftContent, input.commands)) {
        locks.set(id, { turnId: input.turnId, agentName: input.agent.name });
      }
      return { id: `proposal-${created.length}` } as never;
    },
  };
  return { port, locks, created, released };
}

export function fakeRun(
  over: Partial<import("@texera-v2/protocol").AgentRun> = {},
): import("@texera-v2/protocol").AgentRun {
  return {
    id: "run-1",
    wid: 7,
    chatId: "chat-1",
    messageId: null,
    turnId: "turn-1",
    number: 7,
    agent: { handle: "texera", name: "Texera" },
    requestedBy: { uid: 1, name: "alice" },
    reason: "check the filter",
    cuid: 42,
    targetOperatorIds: [],
    status: "pending_approval",
    operators: {},
    errors: [],
    decidedBy: null,
    createdAt: "2026-12-01T00:00:00Z",
    startedAt: null,
    endedAt: null,
    ...over,
  } as import("@texera-v2/protocol").AgentRun;
}

/** In-memory RunPort: records requests and returns the configured outcome. */
export function fakeRunPort(
  outcome:
    | import("../runs/port").RunRequestResult
    | ((input: import("../runs/port").RunRequestInput) => import("../runs/port").RunRequestResult) = {
    ok: true,
    run: fakeRun(),
  },
) {
  const requests: import("../runs/port").RunRequestInput[] = [];
  let handler: import("../runs/port").RunEndedHandler | null = null;
  const port: import("../runs/port").RunPort = {
    async request(input) {
      requests.push(input);
      return typeof outcome === "function" ? outcome(input) : outcome;
    },
    onRunEnded(h) {
      handler = h;
    },
  };
  return {
    port,
    requests,
    end: (run: import("@texera-v2/protocol").AgentRun, ctx: { threadRootId: string | null; token: string }) =>
      handler?.(run, ctx),
  };
}

import type { StoredBytes } from "../attachments/port";

/** In-memory attachment store: records what the agent stored and serves bytes for the ids it knows. */
export function fakeAttachments(initial: Record<string, { bytes: Uint8Array; mediaType: "image/png" }> = {}) {
  // Attachments are chat-scoped: an entry created for a chat reads only there. Initial entries read anywhere.
  const files = new Map<string, StoredBytes & { chatId?: string }>(Object.entries(initial));
  const created: { chatId: string; bytes: Uint8Array; name?: string; width?: number; height?: number; id: string }[] =
    [];
  const port: import("../attachments/port").AttachmentPort = {
    async read(id, chatId) {
      const file = files.get(id);
      if (!file || (file.chatId !== undefined && file.chatId !== chatId)) return null;
      return { bytes: file.bytes, mediaType: file.mediaType };
    },
    async create(input) {
      const id = crypto.randomUUID();
      files.set(id, { bytes: input.bytes, mediaType: input.mediaType, chatId: input.chatId });
      created.push({ ...input, id });
      return {
        id,
        chatId: input.chatId,
        mediaType: input.mediaType,
        size: input.bytes.length,
        name: input.name ?? null,
        width: input.width ?? null,
        height: input.height ?? null,
        createdAt: "2026-12-01T00:00:00Z",
      };
    },
  };
  return { port, created, files };
}

/** A chart source and renderer for viewChart. `html: null` means no results; `png: null` means rendering failed. */
export function fakeCharts(
  opts: {
    chart?: { html: string; label: string } | null;
    png?: Uint8Array | null;
  } = {},
) {
  const rendered: string[] = [];
  const source: import("../render/port").ChartSource = {
    async latestChart() {
      if (opts.chart === null) return null;
      const c = opts.chart ?? { html: "<div>chart</div>", label: "Run #3" };
      return { html: c.html, from: "agent-run", label: c.label, finishedAt: null };
    },
  };
  const renderer: import("../render/port").ChartRenderer = {
    async renderHtml(html) {
      rendered.push(html);
      if (opts.png === null) return null;
      return { png: opts.png ?? new Uint8Array([137, 80, 78, 71]), width: 960, height: 600 };
    },
  };
  return { charts: { source, renderer }, rendered };
}

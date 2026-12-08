/** Shared test data for the agent specs: a small workflow, a small operator catalog and scripted model streams. */
import { simulateReadableStream } from "ai";
import type { OperatorPredicate, WorkflowContent } from "@texera-v2/protocol";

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
      jsonSchema: { type: "object" },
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

import { tool, type ToolSet } from "ai";
import { z } from "zod";
import type { WorkflowContent } from "@texera-v2/protocol";
import type { ChangeStore } from "../ledger/store";
import type { MetadataService } from "../texera/metadata";
import { recentChanges, isInteresting, renderChange } from "./changes";
import { clip, operatorName, operatorNames, renderWorkflowOutline, summarizeProperties } from "./workflow-view";

export interface StepInfo {
  label: string;
  operatorIds?: string[];
}

export interface ToolkitDeps {
  wid: number;
  /** The workflow as the agent sees it this turn. Rejects when Texera is unreachable. */
  workflow(): Promise<WorkflowContent>;
  catalog: MetadataService;
  ledger: ChangeStore;
  /** Ids this turn's draft adds or changes; marked "(proposed)" in reads. */
  proposed?: () => Set<string>;
}

export interface Toolkit {
  tools: ToolSet;
  /** Label shown while a call runs. */
  describeCall(toolName: string, input: unknown): StepInfo;
  /** Label shown once a call finished, based on its output. */
  describeResult(toolName: string, input: unknown, output: unknown): StepInfo;
}

const MAX_CHANGES = 50;
const DEFAULT_CHANGES = 20;

type ErrorOutput = { error: string };

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

async function safely<T extends object>(fn: () => Promise<T>): Promise<T | ErrorOutput> {
  try {
    return await fn();
  } catch (err) {
    return { error: errorText(err) };
  }
}

const THING: Record<string, string> = {
  getWorkflow: "the workflow",
  getOperator: "that operator",
  searchOperators: "the operator catalog",
  getOperatorSchema: "that operator's settings",
  getRecentChanges: "recent changes",
};

const isError = (out: unknown): out is ErrorOutput =>
  typeof out === "object" && out !== null && "error" in out && typeof (out as ErrorOutput).error === "string";

/**
 * Read-only tools for the agent (M4). Every failure comes back as `{ error }` so the model can recover;
 * nothing here writes to the workflow.
 */
export function createToolkit(deps: ToolkitDeps): Toolkit {
  const tools: ToolSet = {
    getWorkflow: tool({
      description: "Read the whole workflow: its operators, their key settings and the links between them.",
      inputSchema: z.object({}),
      execute: async () =>
        safely(async () => ({ outline: renderWorkflowOutline(await deps.workflow(), deps.proposed?.()) })),
    }),

    getOperator: tool({
      description: "Read one operator by its operatorId: its type, name, disabled flag and settings.",
      inputSchema: z.object({ operatorId: z.string().min(1).max(200) }),
      execute: async ({ operatorId }) =>
        safely(async () => {
          const content = await deps.workflow();
          const op = content.operators.find(o => o.operatorID === operatorId);
          if (!op) return { error: `No operator with id ${operatorId} in this workflow` };
          return {
            operator: {
              operatorId: op.operatorID,
              type: op.operatorType,
              name: operatorName(op),
              disabled: op.isDisabled === true,
              proposed: deps.proposed?.().has(op.operatorID) ?? false,
              settings: summarizeProperties(op.operatorProperties ?? {}),
            },
          };
        }),
    }),

    searchOperators: tool({
      description: "Search the operator catalog by name, type or purpose. Use it to find the right native operator.",
      inputSchema: z.object({ query: z.string().min(1).max(100) }),
      execute: async ({ query }) => safely(async () => ({ matches: await deps.catalog.search(query) })),
    }),

    getOperatorSchema: tool({
      description: "Read the settings schema of an operator type from the catalog (fields, required, ports).",
      inputSchema: z.object({ operatorType: z.string().min(1).max(200) }),
      execute: async ({ operatorType }) =>
        safely(async () => {
          const schema = await deps.catalog.schema(operatorType);
          if (!schema) return { error: `Unknown operator type ${operatorType}` };
          return {
            operatorType,
            name: schema.additionalMetadata.userFriendlyName,
            description: schema.additionalMetadata.operatorDescription ?? "",
            inputPorts: schema.additionalMetadata.inputPorts.map(p => p.displayName ?? p.portID),
            outputPorts: schema.additionalMetadata.outputPorts.map(p => p.displayName ?? p.portID),
            jsonSchema: clip(JSON.stringify(schema.jsonSchema), 4000),
          };
        }),
    }),

    getRecentChanges: tool({
      description: "List recent edits to the workflow with their authors (newest last). Moves are left out.",
      inputSchema: z.object({ limit: z.number().int().min(1).max(MAX_CHANGES).optional() }),
      execute: async ({ limit }) =>
        safely(async () => {
          const want = Math.min(limit ?? DEFAULT_CHANGES, MAX_CHANGES);
          const names = operatorNames(await deps.workflow().catch(() => null));
          const changes = (await recentChanges(deps.ledger, deps.wid, 0, want)).filter(isInteresting);
          return { changes: changes.map(c => ({ id: c.id, at: c.createdAt, summary: renderChange(c, names) })) };
        }),
    }),
  };

  return {
    tools,
    describeCall(toolName, input) {
      const i = (input ?? {}) as Record<string, unknown>;
      switch (toolName) {
        case "getWorkflow":
          return { label: "Reading the workflow" };
        case "getOperator":
          return { label: `Looking at operator ${String(i.operatorId ?? "")}`, operatorIds: idList(i.operatorId) };
        case "searchOperators":
          return { label: `Searching operators for "${String(i.query ?? "")}"` };
        case "getOperatorSchema":
          return { label: `Reading the settings of ${String(i.operatorType ?? "")}` };
        case "getRecentChanges":
          return { label: "Checking recent changes" };
        default:
          return { label: `Running ${toolName}` };
      }
    },

    describeResult(toolName, input, output) {
      const i = (input ?? {}) as Record<string, unknown>;
      const o = (output ?? {}) as Record<string, unknown>;
      // The raw error stays out of the step label: it can carry provider or server details.
      if (isError(output)) return { label: `Could not read ${THING[toolName] ?? "that"}` };
      switch (toolName) {
        case "getWorkflow":
          return { label: "Read the workflow" };
        case "getOperator": {
          const op = o.operator as { name: string; operatorId: string };
          return { label: `Looked at ${op.name}`, operatorIds: [op.operatorId] };
        }
        case "searchOperators": {
          const n = Array.isArray(o.matches) ? o.matches.length : 0;
          return { label: `Searched operators for "${String(i.query ?? "")}" (${n} found)` };
        }
        case "getOperatorSchema":
          return { label: `Read the settings of ${String(o.name ?? i.operatorType ?? "")}` };
        case "getRecentChanges": {
          const n = Array.isArray(o.changes) ? o.changes.length : 0;
          return { label: `Checked ${n} recent ${n === 1 ? "change" : "changes"}` };
        }
        default:
          return { label: `Finished ${toolName}` };
      }
    },
  };
}

function idList(value: unknown): string[] {
  return typeof value === "string" && value !== "" ? [value] : [];
}

/**
 * One toolkit out of several (read, edit, run): each tool call is described by the toolkit that owns the tool.
 */
export function mergeToolkits(kits: Toolkit[]): Toolkit {
  const owner = (name: string) => kits.find(k => name in k.tools) ?? kits[0];
  return {
    tools: Object.assign({}, ...kits.map(k => k.tools)) as ToolSet,
    describeCall: (name, input) => owner(name).describeCall(name, input),
    describeResult: (name, input, output) => owner(name).describeResult(name, input, output),
  };
}

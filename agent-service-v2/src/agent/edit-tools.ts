import { tool, type ToolSet } from "ai";
import { z } from "zod";
import {
  applyCommands,
  lockedOperatorIds,
  newLink,
  newOperatorFromSchema,
  type AutonomySettings,
  type Command,
  type OperatorPredicate,
  type WorkflowContent,
} from "@texera-v2/protocol";
import type { ProposalPort } from "../proposals/port";
import type { MetadataService } from "../texera/metadata";
import type { Draft } from "./draft";
import { evaluate, isUdfOperator, type SchemaInfo } from "./policy";
import { dropPlaceholders, validateValues } from "./values";
import type { StepInfo, Toolkit } from "./tools";
import { operatorName } from "./workflow-view";

/** Horizontal gap between an operator and the one placed right of it, and the vertical step per neighbour. */
export const NEIGHBOUR_DX = 220;
export const NEIGHBOUR_DY = 120;

export interface EditToolDeps {
  wid: number;
  turnId: string;
  agentName: string;
  draft: Draft;
  catalog: MetadataService;
  settings: AutonomySettings;
  requesterCanWrite: boolean;
  port: ProposalPort;
  /** Only these tools are offered (follow-up turns offer annotate only). */
  only?: string[];
}

const rationale = z.string().min(1).max(300).describe("Plain words for teammates: why this change, in one sentence.");

type ErrorOutput = { error: string };

/** Keys a setting may use: the properties of the operator's JSON schema. */
export function allowedKeys(schema: { jsonSchema: Record<string, unknown> }): string[] {
  const props = schema.jsonSchema.properties;
  return props && typeof props === "object" ? Object.keys(props) : [];
}

export function unknownKeysMessage(operatorType: string, bad: string[], allowed: string[]): string {
  const list = allowed.length > 0 ? allowed.join(", ") : "none";
  return `Unknown setting(s) for ${operatorType}: ${bad.join(", ")}. Allowed settings: ${list}.`;
}

/** Position for an operator placed right of `anchor` (or right of the right-most operator when there is none). */
export function placementAfter(
  content: WorkflowContent,
  anchor: { operatorID: string } | null,
  neighboursPlaced: number,
): { x: number; y: number } {
  if (anchor) {
    const pos = content.operatorPositions[anchor.operatorID] ?? { x: 0, y: 0 };
    return { x: pos.x + NEIGHBOUR_DX, y: pos.y + NEIGHBOUR_DY * neighboursPlaced };
  }
  let best: { x: number; y: number } | null = null;
  for (const op of content.operators) {
    const pos = content.operatorPositions[op.operatorID];
    if (pos && (best === null || pos.x > best.x)) best = { x: pos.x, y: pos.y };
  }
  return best ? { x: best.x + NEIGHBOUR_DX, y: best.y } : { x: 0, y: 0 };
}

/** Operators a link command touches: the two endpoints of an add, or of the link being removed. */
function linkEndpoints(view: WorkflowContent, cmd: Command): string[] {
  if (cmd.op === "addLink") return [cmd.link.source.operatorID, cmd.link.target.operatorID];
  if (cmd.op === "removeLink") {
    const link = view.links.find(l => l.linkID === cmd.linkId);
    return link ? [link.source.operatorID, link.target.operatorID] : [];
  }
  return [];
}

/** The tool error for an operator held by someone else. */
function heldMessage(name: string, holder: { kind: "proposal" | "turn"; agentName: string }): string {
  const who =
    holder.kind === "proposal" ? `a pending proposal by ${holder.agentName}` : `another turn by ${holder.agentName}`;
  return `${name} is locked by ${who}. Work around it, or tell the user it is held.`;
}

/** Tells the model what was removed from its arguments (empty placeholder entries). */
function droppedNote(dropped: string[]): { note?: string } {
  return dropped.length > 0 ? { note: `Dropped empty placeholder entries from ${dropped.join(", ")}.` } : {};
}

const cmdId = () => `cmd-${crypto.randomUUID()}`;
const nameOf = (op: OperatorPredicate) => operatorName(op);

/**
 * Edit tools for one turn (M5). They only add Commands to the draft; nothing is applied here. Each tool checks the
 * policy, validates against the draft, then takes turn locks on existing operators it changes.
 */
export function createEditTools(deps: EditToolDeps): Toolkit {
  const { draft } = deps;
  /** New operators placed right of each anchor in this turn, to offset the next one. */
  const neighbours = new Map<string, number>();

  /** Runs the policy, validates, locks and adds one command. Returns an error message or null. */
  async function commit(cmd: Command, info: SchemaInfo = {}): Promise<string | null> {
    const policy = evaluate(deps.settings, { requesterCanWrite: deps.requesterCanWrite }, cmd, info);
    if (!policy.ok) return policy.error;
    const invalid = draft.check(cmd);
    if (invalid) return invalid;
    // Link changes take no locks, but they must not rewire an operator another holder has locked.
    const endpointIds = linkEndpoints(draft.view(), cmd);
    if (endpointIds.length > 0) {
      const current = await deps.port.locks(deps.wid);
      for (const id of endpointIds) {
        const held = current.find(
          l => l.operatorId === id && !(l.holder.kind === "turn" && l.holder.id === deps.turnId),
        );
        if (held) return heldMessage(opLabel(id), held.holder);
      }
    }
    const lockIds = lockedOperatorIds(draft.view(), [cmd]);
    if (lockIds.length > 0) {
      const res = await deps.port.acquireTurnLocks(deps.wid, lockIds, {
        turnId: deps.turnId,
        agentName: deps.agentName,
      });
      if (!res.ok) return heldMessage(opLabel(res.operatorId), res.heldBy);
    }
    const added = draft.add(cmd);
    return added.ok ? null : added.error;
  }

  function opLabel(id: string): string {
    const op = draft.view().operators.find(o => o.operatorID === id);
    return op ? nameOf(op) : id;
  }

  const findOp = (id: string) => draft.view().operators.find(o => o.operatorID === id);

  const safely = async <T extends object>(fn: () => Promise<T>): Promise<T | ErrorOutput> => {
    try {
      return await fn();
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  };

  const tools: ToolSet = {
    addOperator: tool({
      description:
        "Propose adding an operator. Use native operators; a Python UDF needs whyNotNative. Optionally place it right of an existing operator and link them.",
      inputSchema: z.object({
        operatorType: z.string().min(1).max(200),
        displayName: z.string().max(80).optional(),
        properties: z.record(z.string(), z.unknown()).optional(),
        after: z.string().min(1).max(200).optional().describe("operatorId to place the new operator right of"),
        linkFromAfter: z
          .boolean()
          .optional()
          .describe("link the anchor's first output to the new operator's first input (default true)"),
        whyNotNative: z.string().max(300).optional(),
        rationale,
      }),
      execute: async input =>
        safely(async () => {
          const schema = await deps.catalog.schema(input.operatorType);
          if (!schema) return { error: `Unknown operator type ${input.operatorType}. Search the catalog for it.` };
          const allowed = allowedKeys(schema);
          const bad = Object.keys(input.properties ?? {}).filter(k => !allowed.includes(k));
          if (bad.length > 0) return { error: unknownKeysMessage(input.operatorType, bad, allowed) };
          // The model's values are checked as given: a placeholder like [{}] is an error that says what to change.
          const valueErrors = validateValues(schema, input.properties ?? {});
          if (valueErrors.length > 0) return { error: `Invalid value: ${valueErrors.join("; ")}.` };

          const view = draft.view();
          const anchor = input.after ? view.operators.find(o => o.operatorID === input.after) : undefined;
          if (input.after && !anchor) return { error: `No operator ${input.after} in this workflow.` };
          const k = anchor ? (neighbours.get(anchor.operatorID) ?? 0) : 0;
          const position = placementAfter(view, anchor ?? null, k);

          const op = newOperatorFromSchema(schema, crypto.randomUUID(), input.displayName);
          // Defaults from the schema may hold empty placeholders that are invalid on their own: they are dropped.
          const defaults = dropPlaceholders(op.operatorProperties);
          op.operatorProperties = { ...defaults.values, ...(input.properties ?? {}) };
          const addCmd = {
            id: cmdId(),
            op: "addOperator",
            operator: op,
            position,
            rationale: input.rationale,
          } as Command;

          let linkCmd: Command | null = null;
          if (anchor && input.linkFromAfter !== false) {
            const from = anchor.outputPorts[0];
            const to = op.inputPorts[0];
            if (from && to) {
              const link = newLink(
                crypto.randomUUID(),
                { operatorID: anchor.operatorID, portID: from.portID },
                { operatorID: op.operatorID, portID: to.portID },
              );
              linkCmd = { id: cmdId(), op: "addLink", link, rationale: input.rationale } as Command;
            }
          }

          // Validate the whole addition before any command enters the draft.
          const probe = applyCommands(view, linkCmd ? [addCmd, linkCmd] : [addCmd]);
          if (probe.errors.length > 0) return { error: probe.errors[0].message };
          const err = await commit(addCmd, {
            operatorType: input.operatorType,
            isUdf: isUdfOperator(input.operatorType, schema.additionalMetadata.operatorGroupName),
            whyNotNative: input.whyNotNative,
          });
          if (err) return { error: err };
          if (anchor) neighbours.set(anchor.operatorID, k + 1);
          let linked = false;
          if (linkCmd) {
            const linkErr = await commit(linkCmd);
            if (linkErr) return { error: linkErr };
            linked = true;
          }
          return {
            ok: true,
            operatorId: op.operatorID,
            linked,
            ...droppedNote(defaults.dropped),
            step: { label: `Proposed adding ${nameOf(op)}`, operatorIds: [op.operatorID] },
          };
        }),
    }),

    setProperties: tool({
      description: "Propose changing settings of an existing operator. Only the settings its schema has are allowed.",
      inputSchema: z.object({
        operatorId: z.string().min(1).max(200),
        set: z.record(z.string(), z.unknown()),
        unset: z.array(z.string()).optional(),
        rationale,
      }),
      execute: async input =>
        safely(async () => {
          const op = findOp(input.operatorId);
          if (!op) return { error: `No operator ${input.operatorId} in this workflow.` };
          const schema = await deps.catalog.schema(op.operatorType);
          const allowed = schema ? allowedKeys(schema) : [];
          const bad = [...Object.keys(input.set), ...(input.unset ?? [])].filter(k => !allowed.includes(k));
          if (bad.length > 0) return { error: unknownKeysMessage(op.operatorType, bad, allowed) };
          const valueErrors = schema ? validateValues(schema, input.set) : [];
          if (valueErrors.length > 0) return { error: `Invalid value: ${valueErrors.join("; ")}.` };
          const cmd = {
            id: cmdId(),
            op: "setProperties",
            operatorId: op.operatorID,
            set: input.set,
            unset: input.unset,
            rationale: input.rationale,
          } as Command;
          const err = await commit(cmd, {
            operatorType: op.operatorType,
            isUdf: isUdfOperator(op.operatorType, schema?.additionalMetadata.operatorGroupName),
          });
          if (err) return { error: err };
          return {
            ok: true,
            step: { label: `Proposed changing ${nameOf(op)}`, operatorIds: [op.operatorID] },
          };
        }),
    }),

    removeOperator: tool({
      description: "Propose removing an operator (with its links).",
      inputSchema: z.object({ operatorId: z.string().min(1).max(200), rationale }),
      execute: async input =>
        safely(async () => {
          const op = findOp(input.operatorId);
          if (!op) return { error: `No operator ${input.operatorId} in this workflow.` };
          const err = await commit({
            id: cmdId(),
            op: "removeOperator",
            operatorId: op.operatorID,
            rationale: input.rationale,
          } as Command);
          if (err) return { error: err };
          return { ok: true, step: { label: `Proposed removing ${nameOf(op)}`, operatorIds: [op.operatorID] } };
        }),
    }),

    renameOperator: tool({
      description: "Propose a new display name for an operator.",
      inputSchema: z.object({
        operatorId: z.string().min(1).max(200),
        displayName: z.string().min(1).max(200),
        rationale,
      }),
      execute: async input =>
        safely(async () => {
          const op = findOp(input.operatorId);
          if (!op) return { error: `No operator ${input.operatorId} in this workflow.` };
          const err = await commit({
            id: cmdId(),
            op: "renameOperator",
            operatorId: op.operatorID,
            displayName: input.displayName,
            rationale: input.rationale,
          } as Command);
          if (err) return { error: err };
          return { ok: true, step: { label: `Proposed renaming ${nameOf(op)}`, operatorIds: [op.operatorID] } };
        }),
    }),

    addLink: tool({
      description:
        "Propose connecting two operators. Ports default to the first output of the source and the first free input of the target.",
      inputSchema: z.object({
        fromOperatorId: z.string().min(1).max(200),
        fromPort: z.string().max(200).optional(),
        toOperatorId: z.string().min(1).max(200),
        toPort: z.string().max(200).optional(),
        rationale,
      }),
      execute: async input =>
        safely(async () => {
          const view = draft.view();
          const from = view.operators.find(o => o.operatorID === input.fromOperatorId);
          const to = view.operators.find(o => o.operatorID === input.toOperatorId);
          if (!from) return { error: `No operator ${input.fromOperatorId} in this workflow.` };
          if (!to) return { error: `No operator ${input.toOperatorId} in this workflow.` };
          const fromPort = input.fromPort ?? from.outputPorts[0]?.portID;
          if (!fromPort) return { error: `${nameOf(from)} has no output port.` };
          const toPort =
            input.toPort ??
            to.inputPorts.find(
              p => !view.links.some(l => l.target.operatorID === to.operatorID && l.target.portID === p.portID),
            )?.portID;
          if (!toPort) return { error: `${nameOf(to)} has no free input port.` };
          const link = newLink(
            crypto.randomUUID(),
            { operatorID: from.operatorID, portID: fromPort },
            { operatorID: to.operatorID, portID: toPort },
          );
          const err = await commit({ id: cmdId(), op: "addLink", link, rationale: input.rationale } as Command);
          if (err) return { error: err };
          return {
            ok: true,
            step: {
              label: `Proposed linking ${nameOf(from)} → ${nameOf(to)}`,
              operatorIds: [from.operatorID, to.operatorID],
            },
          };
        }),
    }),

    removeLink: tool({
      description: "Propose removing a link by its linkId.",
      inputSchema: z.object({ linkId: z.string().min(1).max(200), rationale }),
      execute: async input =>
        safely(async () => {
          if (!draft.view().links.some(l => l.linkID === input.linkId)) {
            return { error: `No link ${input.linkId} in this workflow.` };
          }
          const err = await commit({
            id: cmdId(),
            op: "removeLink",
            linkId: input.linkId,
            rationale: input.rationale,
          } as Command);
          if (err) return { error: err };
          return { ok: true, step: { label: "Proposed removing a link", operatorIds: [] } };
        }),
    }),

    setDisabled: tool({
      description: "Propose disabling or re-enabling an operator.",
      inputSchema: z.object({ operatorId: z.string().min(1).max(200), disabled: z.boolean(), rationale }),
      execute: async input =>
        safely(async () => {
          const op = findOp(input.operatorId);
          if (!op) return { error: `No operator ${input.operatorId} in this workflow.` };
          const err = await commit({
            id: cmdId(),
            op: "setDisabled",
            operatorId: op.operatorID,
            disabled: input.disabled,
            rationale: input.rationale,
          } as Command);
          if (err) return { error: err };
          const verb = input.disabled ? "disabling" : "enabling";
          return { ok: true, step: { label: `Proposed ${verb} ${nameOf(op)}`, operatorIds: [op.operatorID] } };
        }),
    }),

    annotate: tool({
      description:
        "Leave a note on an operator on the canvas, without changing the workflow. Use it to explain things when asked.",
      inputSchema: z.object({
        operatorId: z.string().min(1).max(200),
        text: z.string().min(1).max(1000),
        rationale,
      }),
      execute: async input =>
        safely(async () => {
          const op = findOp(input.operatorId);
          if (!op) return { error: `No operator ${input.operatorId} in this workflow.` };
          const err = await commit({
            id: cmdId(),
            op: "annotate",
            operatorId: op.operatorID,
            text: input.text,
            rationale: input.rationale,
          } as Command);
          if (err) return { error: err };
          return { ok: true, step: { label: `Noted on ${nameOf(op)}`, operatorIds: [op.operatorID] } };
        }),
    }),

    describeProposal: tool({
      description: "Give the proposal a short title (at most 80 characters) that teammates see first.",
      inputSchema: z.object({ title: z.string().min(1).max(80) }),
      execute: async input => {
        draft.title = input.title;
        return { ok: true, step: { label: `Titled the proposal "${input.title}"`, operatorIds: [] } };
      },
    }),
  };

  const offered: ToolSet = Object.fromEntries(
    Object.entries(tools).filter(([name]) => !deps.only || deps.only.includes(name)),
  );
  return {
    tools: offered,
    describeCall(toolName) {
      return { label: `Working on ${toolName}` } as StepInfo;
    },
    describeResult(toolName, _input, output) {
      const step = (output as { step?: StepInfo } | null)?.step;
      if (step) return step;
      if ((output as ErrorOutput | null)?.error) return { label: `Could not propose the ${toolName} change` };
      return { label: `Finished ${toolName}` };
    },
  };
}

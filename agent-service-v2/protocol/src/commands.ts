/**
 * Workflow edit Commands (spec 05). One reducer, used by the server (apply) and the client (preview):
 * `applyCommands(content, commands)` never throws; invalid commands are reported in `errors` and skipped.
 */
import * as Y from "yjs";
import { z } from "zod";
import type { OperatorLink, OperatorPredicate, Point } from "./graph";
import type { WorkflowContent } from "./workflow";
import {
  addLink as yAddLink,
  addOperator as yAddOperator,
  canonicalJson,
  patchOperatorProperties,
  removeLink as yRemoveLink,
  removeOperator as yRemoveOperator,
  setOperatorField,
} from "./yjs";

const PointSchema = z.object({ x: z.number(), y: z.number() });
const PortSchema = z.object({ operatorID: z.string(), portID: z.string() });
const LinkSchema = z.object({ linkID: z.string(), source: PortSchema, target: PortSchema });
const PortDescriptionSchema = z.object({ portID: z.string(), displayName: z.string().optional() }).passthrough();
const OperatorSchema = z
  .object({
    operatorID: z.string(),
    operatorType: z.string(),
    operatorVersion: z.string(),
    operatorProperties: z.record(z.string(), z.unknown()),
    inputPorts: z.array(PortDescriptionSchema),
    outputPorts: z.array(PortDescriptionSchema),
    showAdvanced: z.boolean(),
  })
  .passthrough();

/** Validated at runtime by the zod shapes above, typed as the protocol graph types. */
const OperatorField = z.custom<OperatorPredicate>(v => OperatorSchema.safeParse(v).success, "invalid operator");
const LinkField = z.custom<OperatorLink>(v => LinkSchema.safeParse(v).success, "invalid link");

const base = { id: z.string(), rationale: z.string().max(1000) };

export const CommandSchema = z.discriminatedUnion("op", [
  z.object({ ...base, op: z.literal("addOperator"), operator: OperatorField, position: PointSchema }),
  z.object({ ...base, op: z.literal("removeOperator"), operatorId: z.string() }),
  z.object({
    ...base,
    op: z.literal("setProperties"),
    operatorId: z.string(),
    set: z.record(z.string(), z.unknown()),
    unset: z.array(z.string()).optional(),
  }),
  z.object({ ...base, op: z.literal("renameOperator"), operatorId: z.string(), displayName: z.string().max(200) }),
  z.object({ ...base, op: z.literal("addLink"), link: LinkField }),
  z.object({ ...base, op: z.literal("removeLink"), linkId: z.string() }),
  z.object({ ...base, op: z.literal("setDisabled"), operatorId: z.string(), disabled: z.boolean() }),
  /** No structural change: becomes an explanation/note annotation on the operator. */
  z.object({ ...base, op: z.literal("annotate"), operatorId: z.string(), text: z.string().max(1000) }),
]);
export type Command = z.infer<typeof CommandSchema>;
export type CommandOp = Command["op"];

export interface CommandError {
  commandId: string;
  message: string;
}

export interface ApplyResult {
  content: WorkflowContent;
  errors: CommandError[];
  /** Ids of the commands that were applied. */
  applied: string[];
}

const clone = <T>(v: T): T => structuredClone(v);

function checkPort(content: WorkflowContent, port: { operatorID: string; portID: string }, side: "in" | "out") {
  const op = content.operators.find(o => o.operatorID === port.operatorID);
  if (!op) return `operator ${port.operatorID} does not exist`;
  const ports = side === "out" ? op.outputPorts : op.inputPorts;
  if (!ports.some(p => p.portID === port.portID)) return `operator ${port.operatorID} has no port ${port.portID}`;
  return null;
}

/** Applies one command to `c` in place; returns an error message or null. */
function applyOne(c: WorkflowContent, cmd: Command): string | null {
  const findOp = (id: string) => c.operators.find(o => o.operatorID === id);
  switch (cmd.op) {
    case "addOperator": {
      if (findOp(cmd.operator.operatorID)) return `operator ${cmd.operator.operatorID} already exists`;
      c.operators.push(clone(cmd.operator) as OperatorPredicate);
      c.operatorPositions[cmd.operator.operatorID] = { x: cmd.position.x, y: cmd.position.y };
      return null;
    }
    case "removeOperator": {
      if (!findOp(cmd.operatorId)) return `operator ${cmd.operatorId} does not exist`;
      c.operators = c.operators.filter(o => o.operatorID !== cmd.operatorId);
      c.links = c.links.filter(l => l.source.operatorID !== cmd.operatorId && l.target.operatorID !== cmd.operatorId);
      delete c.operatorPositions[cmd.operatorId];
      return null;
    }
    case "setProperties": {
      const op = findOp(cmd.operatorId);
      if (!op) return `operator ${cmd.operatorId} does not exist`;
      op.operatorProperties = { ...op.operatorProperties, ...clone(cmd.set) };
      for (const k of cmd.unset ?? []) delete op.operatorProperties[k];
      return null;
    }
    case "renameOperator": {
      const op = findOp(cmd.operatorId);
      if (!op) return `operator ${cmd.operatorId} does not exist`;
      op.customDisplayName = cmd.displayName;
      return null;
    }
    case "setDisabled": {
      const op = findOp(cmd.operatorId);
      if (!op) return `operator ${cmd.operatorId} does not exist`;
      op.isDisabled = cmd.disabled;
      return null;
    }
    case "addLink": {
      if (c.links.some(l => l.linkID === cmd.link.linkID)) return `link ${cmd.link.linkID} already exists`;
      const err = checkPort(c, cmd.link.source, "out") ?? checkPort(c, cmd.link.target, "in");
      if (err) return err;
      if (cmd.link.source.operatorID === cmd.link.target.operatorID) return "an operator cannot link to itself";
      const dup = c.links.some(
        l =>
          l.source.operatorID === cmd.link.source.operatorID &&
          l.source.portID === cmd.link.source.portID &&
          l.target.operatorID === cmd.link.target.operatorID &&
          l.target.portID === cmd.link.target.portID,
      );
      if (dup) return "these ports are already linked";
      c.links.push(clone(cmd.link) as OperatorLink);
      return null;
    }
    case "removeLink": {
      if (!c.links.some(l => l.linkID === cmd.linkId)) return `link ${cmd.linkId} does not exist`;
      c.links = c.links.filter(l => l.linkID !== cmd.linkId);
      return null;
    }
    case "annotate":
      return findOp(cmd.operatorId) ? null : `operator ${cmd.operatorId} does not exist`;
  }
}

/** Pure: returns new content with every valid command applied in order. */
export function applyCommands(content: WorkflowContent, commands: Command[]): ApplyResult {
  const c = clone(content);
  const errors: CommandError[] = [];
  const applied: string[] = [];
  for (const cmd of commands) {
    const err = applyOne(c, cmd);
    if (err) errors.push({ commandId: cmd.id, message: err });
    else applied.push(cmd.id);
  }
  return { content: c, errors, applied };
}

/* ------------------------------------------------------------ entities ------------------------------------------------------------ */

/** Entity ids are operator ids and link ids (both globally unique strings). */
export interface TouchedEntities {
  added: string[];
  /** Existing entities whose content changes. */
  modified: string[];
  removed: string[];
  /** Operators the commands refer to without changing them (link endpoints, annotations). */
  read: string[];
}

export function touchedEntities(content: WorkflowContent, commands: Command[]): TouchedEntities {
  const added = new Set<string>();
  const modified = new Set<string>();
  const removed = new Set<string>();
  const read = new Set<string>();
  for (const cmd of commands) {
    switch (cmd.op) {
      case "addOperator":
        added.add(cmd.operator.operatorID);
        break;
      case "removeOperator":
        removed.add(cmd.operatorId);
        for (const l of content.links) {
          if (l.source.operatorID === cmd.operatorId || l.target.operatorID === cmd.operatorId) removed.add(l.linkID);
        }
        break;
      case "setProperties":
      case "renameOperator":
      case "setDisabled":
        modified.add(cmd.operatorId);
        break;
      case "addLink":
        added.add(cmd.link.linkID);
        read.add(cmd.link.source.operatorID);
        read.add(cmd.link.target.operatorID);
        break;
      case "removeLink":
        removed.add(cmd.linkId);
        break;
      case "annotate":
        read.add(cmd.operatorId);
        break;
    }
  }
  for (const id of added) {
    modified.delete(id);
    read.delete(id);
  }
  for (const id of removed) modified.delete(id);
  for (const id of [...modified, ...removed]) read.delete(id);
  return { added: [...added], modified: [...modified], removed: [...removed], read: [...read] };
}

/** Operators a proposal locks: the existing operators it modifies or removes (spec 05 "Locks"). */
export function lockedOperatorIds(content: WorkflowContent, commands: Command[]): string[] {
  const t = touchedEntities(content, commands);
  const ops = new Set(content.operators.map(o => o.operatorID));
  return [...t.modified, ...t.removed].filter(id => ops.has(id));
}

/** Stable hash input for one entity (operator incl. nothing positional, or link); null when absent. */
export function entityJson(content: WorkflowContent, id: string): string | null {
  const op = content.operators.find(o => o.operatorID === id);
  if (op) return canonicalJson(op);
  const link = content.links.find(l => l.linkID === id);
  if (link) return canonicalJson(link);
  return null;
}

/** FNV-1a 32-bit hex: small, synchronous and identical in Node and browsers. Good enough for change detection. */
export function hashString(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** `baseRevisions`: hash of every existing entity the commands read, modify or remove ("absent" if missing). */
export function baseRevisions(content: WorkflowContent, commands: Command[]): Record<string, string> {
  const t = touchedEntities(content, commands);
  const out: Record<string, string> = {};
  for (const id of [...t.modified, ...t.removed, ...t.read]) {
    const json = entityJson(content, id);
    out[id] = json === null ? "absent" : hashString(json);
  }
  return out;
}

export interface StaleCheck {
  /** Entities the proposal modifies or removes that changed since the draft: accepting is not allowed. */
  conflicts: string[];
  /** Entities it only reads that changed: accepting is allowed with a warning. */
  warnings: string[];
}

export function checkStale(
  current: WorkflowContent,
  commands: Command[],
  base: Record<string, string>,
  draftContent?: WorkflowContent,
): StaleCheck {
  const t = touchedEntities(draftContent ?? current, commands);
  const writes = new Set([...t.modified, ...t.removed]);
  const conflicts: string[] = [];
  const warnings: string[] = [];
  for (const [id, hash] of Object.entries(base)) {
    const json = entityJson(current, id);
    const now = json === null ? "absent" : hashString(json);
    if (now === hash) continue;
    (writes.has(id) ? conflicts : warnings).push(id);
  }
  return { conflicts, warnings };
}

/* ------------------------------------------------------------ revert ------------------------------------------------------------ */

/**
 * Commands that undo `commands` when applied to the content they produced. `before` is the content the
 * commands were applied to. Annotate commands have no inverse. Rationale of each inverse: "Revert: <original>".
 */
export function inverseCommands(before: WorkflowContent, commands: Command[]): Command[] {
  const out: Command[] = [];
  let state = clone(before);
  for (const cmd of commands) {
    const r = applyCommands(state, [cmd]);
    if (r.errors.length) continue;
    const inv = invertOne(state, cmd);
    out.unshift(
      ...inv.map((c, i) => ({ ...c, id: `${cmd.id}-revert-${i}`, rationale: `Revert: ${cmd.rationale}` }) as Command),
    );
    state = r.content;
  }
  return out;
}

type Inv = Omit<Command, "id" | "rationale">;
function invertOne(state: WorkflowContent, cmd: Command): Inv[] {
  switch (cmd.op) {
    case "addOperator":
      return [{ op: "removeOperator", operatorId: cmd.operator.operatorID } as Inv];
    case "removeOperator": {
      const op = state.operators.find(o => o.operatorID === cmd.operatorId)!;
      const pos: Point = state.operatorPositions[cmd.operatorId] ?? { x: 0, y: 0 };
      const links = state.links.filter(
        l => l.source.operatorID === cmd.operatorId || l.target.operatorID === cmd.operatorId,
      );
      // The operator first, then the links that pointed at it.
      return [
        { op: "addOperator", operator: clone(op), position: pos } as Inv,
        ...links.map(l => ({ op: "addLink", link: clone(l) }) as Inv),
      ];
    }
    case "setProperties": {
      const op = state.operators.find(o => o.operatorID === cmd.operatorId)!;
      const set: Record<string, unknown> = {};
      const unset: string[] = [];
      for (const k of [...Object.keys(cmd.set), ...(cmd.unset ?? [])]) {
        if (k in op.operatorProperties) set[k] = clone(op.operatorProperties[k]);
        else unset.push(k);
      }
      return [{ op: "setProperties", operatorId: cmd.operatorId, set, unset } as Inv];
    }
    case "renameOperator": {
      const op = state.operators.find(o => o.operatorID === cmd.operatorId)!;
      return [{ op: "renameOperator", operatorId: cmd.operatorId, displayName: op.customDisplayName ?? "" } as Inv];
    }
    case "setDisabled": {
      const op = state.operators.find(o => o.operatorID === cmd.operatorId)!;
      return [{ op: "setDisabled", operatorId: cmd.operatorId, disabled: !!op.isDisabled } as Inv];
    }
    case "addLink":
      return [{ op: "removeLink", linkId: cmd.link.linkID } as Inv];
    case "removeLink": {
      const link = state.links.find(l => l.linkID === cmd.linkId)!;
      return [{ op: "addLink", link: clone(link) } as Inv];
    }
    case "annotate":
      return [];
  }
}

/* ------------------------------------------------------------ Yjs ------------------------------------------------------------ */

/**
 * Applies commands to a live Yjs doc in ONE transaction with `origin`, using the fine-grained edit helpers
 * (so concurrent edits merge). Validates against the doc's current content first; invalid commands are skipped
 * and reported, exactly like `applyCommands`.
 */
export function applyCommandsToDoc(
  doc: Y.Doc,
  current: WorkflowContent,
  commands: Command[],
  origin?: unknown,
): ApplyResult {
  const result = applyCommands(current, commands);
  const ok = new Set(result.applied);
  doc.transact(() => {
    for (const cmd of commands) {
      if (!ok.has(cmd.id)) continue;
      switch (cmd.op) {
        case "addOperator":
          yAddOperator(doc, cmd.operator as OperatorPredicate, cmd.position);
          break;
        case "removeOperator":
          yRemoveOperator(doc, cmd.operatorId);
          break;
        case "setProperties":
          patchOperatorProperties(doc, cmd.operatorId, cmd.set, cmd.unset ?? []);
          break;
        case "renameOperator":
          setOperatorField(doc, cmd.operatorId, "customDisplayName", cmd.displayName);
          break;
        case "setDisabled":
          setOperatorField(doc, cmd.operatorId, "isDisabled", cmd.disabled);
          break;
        case "addLink":
          yAddLink(doc, cmd.link as OperatorLink);
          break;
        case "removeLink":
          yRemoveLink(doc, cmd.linkId);
          break;
        case "annotate":
          break;
      }
    }
  }, origin);
  return result;
}

/**
 * Yjs codec for a Texera workflow, byte-compatible with the Angular app's shared model
 * (frontend/src/app/workspace/service/workflow-graph/model/shared-model.ts):
 *   operatorIDMap      operatorID  -> operator as Y types (string→Y.Text, object→Y.Map, array→Y.Array)
 *   operatorLinkMap    linkID      -> plain OperatorLink
 *   elementPositionMap elementID   -> plain Point (operators and comment boxes)
 *   commentBoxMap      boxID       -> comment box as Y types
 *   contentMeta        "settings"  -> plain WorkflowSettings, "formBinding" -> plain value | null
 * Used by agent-service-v2 (server doc, persistence, ledger) and frontend-v2 (canvas).
 */
import * as Y from "yjs";
import type { CommentBox, OperatorLink, OperatorPredicate, Point } from "./graph";
import { EMPTY_WORKFLOW_CONTENT, type WorkflowContent, type WorkflowSettings } from "./workflow";

export const Y_KEYS = {
  operators: "operatorIDMap",
  links: "operatorLinkMap",
  positions: "elementPositionMap",
  commentBoxes: "commentBoxMap",
  contentMeta: "contentMeta",
  debug: "debugActions",
} as const;

export interface WorkflowMaps {
  operators: Y.Map<Y.Map<unknown>>;
  links: Y.Map<OperatorLink>;
  positions: Y.Map<Point>;
  commentBoxes: Y.Map<Y.Map<unknown>>;
  contentMeta: Y.Map<unknown>;
}

export function getWorkflowMaps(doc: Y.Doc): WorkflowMaps {
  return {
    operators: doc.getMap(Y_KEYS.operators),
    links: doc.getMap(Y_KEYS.links),
    positions: doc.getMap(Y_KEYS.positions),
    commentBoxes: doc.getMap(Y_KEYS.commentBoxes),
    contentMeta: doc.getMap(Y_KEYS.contentMeta),
  };
}

/** Port of the Angular `createYTypeFromObject`: strings → Y.Text, arrays → Y.Array, plain objects → Y.Map. */
export function toYType(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return new Y.Text(value);
  if (Array.isArray(value)) {
    const arr = new Y.Array<unknown>();
    const items = value.filter(v => v !== null && v !== undefined).map(toYType);
    if (items.length) arr.push(items);
    return arr;
  }
  if (typeof value === "object") {
    if (Object.getPrototypeOf(value) !== Object.prototype) {
      throw new TypeError(`Cannot create a Y type from ${Object.prototype.toString.call(value)}`);
    }
    const map = new Y.Map<unknown>();
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) map.set(k, toYType(v));
    }
    return map;
  }
  return value; // number, boolean
}

/** Plain JSON of a value read from the doc (Y types → JSON, plain values unchanged). */
export function fromYType<T = unknown>(value: unknown): T {
  if (value instanceof Y.AbstractType) return value.toJSON() as T;
  return value as T;
}

/** Fills an empty doc from persisted content, in one transaction. */
export function workflowToYDoc(content: WorkflowContent, doc: Y.Doc = new Y.Doc(), origin?: unknown): Y.Doc {
  const m = getWorkflowMaps(doc);
  doc.transact(() => {
    for (const op of content.operators ?? []) m.operators.set(op.operatorID, toYType(op) as Y.Map<unknown>);
    for (const link of content.links ?? []) m.links.set(link.linkID, link);
    for (const [id, p] of Object.entries(content.operatorPositions ?? {})) m.positions.set(id, { x: p.x, y: p.y });
    for (const box of content.commentBoxes ?? []) {
      m.commentBoxes.set(box.commentBoxID, toYType(box) as Y.Map<unknown>);
      m.positions.set(box.commentBoxID, { ...box.commentBoxPosition });
    }
    m.contentMeta.set("settings", { ...(content.settings ?? EMPTY_WORKFLOW_CONTENT.settings) });
    if (content.formBinding !== undefined) m.contentMeta.set("formBinding", content.formBinding as never);
  }, origin);
  return doc;
}

/** Reads the doc back into persisted content (what /api/workflow/persist stores). */
export function yDocToWorkflow(doc: Y.Doc): WorkflowContent {
  const m = getWorkflowMaps(doc);
  // Entries come from clients: skip anything that is not an object with the right id.
  const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
  const operators = [...m.operators.entries()]
    .map(([id, v]) => [id, fromYType<unknown>(v)] as const)
    .filter(([id, v]) => isRecord(v) && v.operatorID === id)
    .map(([, v]) => v as unknown as OperatorPredicate);
  const operatorPositions: Record<string, Point> = {};
  for (const op of operators) {
    const p = m.positions.get(op.operatorID);
    if (p) operatorPositions[op.operatorID] = { x: p.x, y: p.y };
  }
  const commentBoxes = [...m.commentBoxes.values()]
    .map(v => fromYType<unknown>(v))
    .filter((v): v is CommentBox => isRecord(v) && typeof v.commentBoxID === "string")
    .map(box => {
      const p = m.positions.get(box.commentBoxID);
      return p ? { ...box, commentBoxPosition: { x: p.x, y: p.y } } : box;
    });
  const settings =
    (m.contentMeta.get("settings") as WorkflowSettings | null | undefined) ?? EMPTY_WORKFLOW_CONTENT.settings;
  const content: WorkflowContent = {
    operators,
    operatorPositions,
    links: [...m.links.values()]
      .filter(l => isRecord(l) && isRecord(l.source) && isRecord(l.target))
      .map(l => ({ ...l })),
    commentBoxes,
    settings: { ...settings },
  };
  const formBinding = m.contentMeta.get("formBinding");
  if (formBinding !== undefined && formBinding !== null) content.formBinding = formBinding;
  return content;
}

/** JSON with object keys sorted recursively, so equal content gives equal strings (for hashing). */
export function canonicalJson(value: unknown): string {
  const norm = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(norm);
    if (v && typeof v === "object") {
      return Object.fromEntries(
        Object.keys(v as object)
          .sort()
          .filter(k => (v as Record<string, unknown>)[k] !== undefined)
          .map(k => [k, norm((v as Record<string, unknown>)[k])]),
      );
    }
    return v;
  };
  return JSON.stringify(norm(value));
}

/* ------------------------------------------------------------------ edits ------------------------------------------------------------------ */
// All edit helpers run in one transaction with the given origin, so undo managers and the ledger can attribute them.

export function readOperator(doc: Y.Doc, operatorID: string): OperatorPredicate | undefined {
  const y = getWorkflowMaps(doc).operators.get(operatorID);
  return y ? fromYType<OperatorPredicate>(y) : undefined;
}

export function addOperator(doc: Y.Doc, op: OperatorPredicate, position: Point, origin?: unknown): void {
  const m = getWorkflowMaps(doc);
  doc.transact(() => {
    m.operators.set(op.operatorID, toYType(op) as Y.Map<unknown>);
    m.positions.set(op.operatorID, { x: position.x, y: position.y });
  }, origin);
}

/** Removes an operator, its position and every link touching it. */
export function removeOperator(doc: Y.Doc, operatorID: string, origin?: unknown): void {
  const m = getWorkflowMaps(doc);
  doc.transact(() => {
    for (const [id, link] of m.links.entries()) {
      if (link.source.operatorID === operatorID || link.target.operatorID === operatorID) m.links.delete(id);
    }
    m.positions.delete(operatorID);
    m.operators.delete(operatorID);
  }, origin);
}

export function moveElement(doc: Y.Doc, elementID: string, position: Point, origin?: unknown): void {
  doc.transact(() => getWorkflowMaps(doc).positions.set(elementID, { x: position.x, y: position.y }), origin);
}

export function addLink(doc: Y.Doc, link: OperatorLink, origin?: unknown): void {
  doc.transact(() => getWorkflowMaps(doc).links.set(link.linkID, link), origin);
}

export function removeLink(doc: Y.Doc, linkID: string, origin?: unknown): void {
  doc.transact(() => getWorkflowMaps(doc).links.delete(linkID), origin);
}

/** Sets top-level operator fields that are plain values or strings (customDisplayName, isDisabled, viewResult, ...). */
export function setOperatorField(
  doc: Y.Doc,
  operatorID: string,
  field: "customDisplayName" | "isDisabled" | "viewResult" | "markedForReuse" | "showAdvanced",
  value: string | boolean,
  origin?: unknown,
): void {
  const y = getWorkflowMaps(doc).operators.get(operatorID);
  if (!y) throw new Error(`operator ${operatorID} does not exist`);
  doc.transact(() => {
    const current = y.get(field);
    if (typeof value === "string" && current instanceof Y.Text) {
      if (current.toString() !== value) {
        current.delete(0, current.length);
        current.insert(0, value);
      }
    } else {
      y.set(field, toYType(value));
    }
  }, origin);
}

/**
 * Writes only the changed keys of `operatorProperties` (fine-grained, so concurrent edits to
 * different properties merge). Keys in `unset` are removed. Equal values are left untouched.
 */
export function patchOperatorProperties(
  doc: Y.Doc,
  operatorID: string,
  set: Record<string, unknown>,
  unset: string[] = [],
  origin?: unknown,
): void {
  const y = getWorkflowMaps(doc).operators.get(operatorID);
  if (!y) throw new Error(`operator ${operatorID} does not exist`);
  doc.transact(() => {
    let props = y.get("operatorProperties") as Y.Map<unknown> | undefined;
    if (!(props instanceof Y.Map)) {
      props = new Y.Map<unknown>();
      y.set("operatorProperties", props);
    }
    for (const [k, v] of Object.entries(set)) {
      if (v === undefined) continue;
      if (canonicalJson(fromYType(props.get(k))) === canonicalJson(v)) continue;
      const cur = props.get(k);
      if (typeof v === "string" && cur instanceof Y.Text) {
        cur.delete(0, cur.length);
        cur.insert(0, v);
      } else {
        props.set(k, toYType(v));
      }
    }
    for (const k of unset) props.delete(k);
  }, origin);
}

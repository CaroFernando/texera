import { canonicalJson, type OperatorLink, type OperatorPredicate, type WorkflowContent } from "@texera-v2/protocol";

export interface ChangeDraft {
  op: string;
  entityId: string | null;
  before: unknown;
  after: unknown;
}

const TOGGLE_FIELDS = ["isDisabled", "viewResult", "markedForReuse"] as const;

const same = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b);

function pick(source: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  return Object.fromEntries(keys.map(k => [k, source[k] ?? null]));
}

/** Semantic changes between two workflow snapshots, in a stable order. Pure: no I/O. */
export function diffWorkflows(before: WorkflowContent, after: WorkflowContent): ChangeDraft[] {
  const out: ChangeDraft[] = [];
  const bOps = new Map<string, OperatorPredicate>((before.operators ?? []).map(o => [o.operatorID, o]));
  const aOps = new Map<string, OperatorPredicate>((after.operators ?? []).map(o => [o.operatorID, o]));

  for (const [id, op] of aOps) {
    if (!bOps.has(id)) out.push({ op: "addOperator", entityId: id, before: null, after: op });
  }
  for (const [id, op] of bOps) {
    if (!aOps.has(id)) out.push({ op: "removeOperator", entityId: id, before: op, after: null });
  }

  for (const [id, a] of aOps) {
    const b = bOps.get(id);
    if (!b) continue;
    const bp = b.operatorProperties ?? {};
    const ap = a.operatorProperties ?? {};
    const changed = [...new Set([...Object.keys(bp), ...Object.keys(ap)])].filter(k => !same(bp[k], ap[k])).sort();
    if (changed.length > 0) {
      out.push({ op: "setProperties", entityId: id, before: pick(bp, changed), after: pick(ap, changed) });
    }
    if (!same(b.customDisplayName, a.customDisplayName)) {
      out.push({
        op: "renameOperator",
        entityId: id,
        before: b.customDisplayName ?? null,
        after: a.customDisplayName ?? null,
      });
    }
    for (const field of TOGGLE_FIELDS) {
      if (!same(b[field], a[field])) {
        out.push({
          op: "toggleOperator",
          entityId: id,
          before: { [field]: b[field] ?? null },
          after: { [field]: a[field] ?? null },
        });
      }
    }
  }

  const bLinks = new Map<string, OperatorLink>((before.links ?? []).map(l => [l.linkID, l]));
  const aLinks = new Map<string, OperatorLink>((after.links ?? []).map(l => [l.linkID, l]));
  for (const [id, link] of aLinks) {
    if (!bLinks.has(id)) out.push({ op: "addLink", entityId: id, before: null, after: link });
  }
  for (const [id, link] of bLinks) {
    if (!aLinks.has(id)) out.push({ op: "removeLink", entityId: id, before: link, after: null });
  }

  const bPos = before.operatorPositions ?? {};
  const aPos = after.operatorPositions ?? {};
  for (const id of Object.keys(aPos)) {
    if (!bOps.has(id) || !aOps.has(id) || !bPos[id]) continue;
    if (!same(bPos[id], aPos[id])) {
      out.push({ op: "moveOperator", entityId: id, before: bPos[id], after: aPos[id] });
    }
  }

  if (!same(before.settings, after.settings)) {
    out.push({ op: "setSettings", entityId: null, before: before.settings, after: after.settings });
  }
  return out;
}

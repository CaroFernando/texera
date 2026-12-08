import type { Edge } from "@xyflow/react";
import {
  EMPTY_WORKFLOW_CONTENT,
  applyCommands,
  canonicalJson,
  layoutAddedOperators,
  type Command,
  type OperatorLink,
  type OperatorPredicate,
  type WorkflowContent,
} from "@texera-v2/protocol";
import type { WorkflowGraph } from "./use-workflow-graph";

/** Preview overlay (proposal not yet applied): what the proposal adds, changes or removes. */
export type PreviewKind = "added" | "modified" | "removed";

export interface PreviewChange {
  label: string;
  before: string;
  after: string;
}

export interface PreviewItem {
  kind: PreviewKind;
  /** Rationales of the commands that touch this item (deduplicated, in command order). */
  rationales: string[];
  /** Property-level diff; only set for "modified" operators. */
  changes: PreviewChange[];
}

export interface PreviewPlan {
  /** The workflow after the commands. Used for the overlay only; never written to the doc. */
  content: WorkflowContent;
  /** Operators added, modified or removed, keyed by operator id. */
  operators: Record<string, PreviewItem>;
  /** Links added or removed, keyed by link id. */
  links: Record<string, PreviewItem>;
  /** Operators the overlay draws as ghosts (added by the proposal). */
  ghostOperators: OperatorPredicate[];
  /** Links the overlay draws as ghosts (added by the proposal). */
  ghostLinks: OperatorLink[];
  /** Commands that could not be applied to the current workflow. */
  errors: { commandId: string; message: string }[];
}

const MAX_VALUE_LENGTH = 60;

/** Stringified property value, truncated for the diff tooltip. */
export function formatPreviewValue(value: unknown, max = MAX_VALUE_LENGTH): string {
  if (value === undefined) return "unset";
  let text: string;
  try {
    text = JSON.stringify(value) ?? String(value);
  } catch {
    text = String(value);
  }
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Field-level diff of one operator (display name, disabled flag, properties). */
export function propertyChanges(before: OperatorPredicate, after: OperatorPredicate): PreviewChange[] {
  const out: PreviewChange[] = [];
  const push = (label: string, b: unknown, a: unknown) => {
    if (canonicalJson(b) !== canonicalJson(a)) {
      out.push({ label, before: formatPreviewValue(b), after: formatPreviewValue(a) });
    }
  };
  push("Name", before.customDisplayName, after.customDisplayName);
  push("Disabled", before.isDisabled === true, after.isDisabled === true);
  const keys = new Set([...Object.keys(before.operatorProperties), ...Object.keys(after.operatorProperties)]);
  for (const key of [...keys].sort()) {
    push(key, before.operatorProperties[key], after.operatorProperties[key]);
  }
  return out;
}

/** Live workflow content as the protocol reducer expects it. */
export function graphToContent(graph: WorkflowGraph): WorkflowContent {
  return {
    operators: graph.operators,
    links: graph.links,
    operatorPositions: graph.positions,
    commentBoxes: [],
    settings: EMPTY_WORKFLOW_CONTENT.settings,
  };
}

/**
 * Builds the overlay plan: diffs the workflow before and after `commands`, and attaches each command's rationale.
 * Added operators are placed with `layoutAddedOperators` against the current canvas, the same placement the
 * server uses at accept, so ghosts never sit on top of existing operators or of each other.
 */
export function buildPreview(before: WorkflowContent, proposed: Command[]): PreviewPlan {
  const commands = layoutAddedOperators(before, proposed);
  const result = applyCommands(before, commands);
  const after = result.content;
  const applied = new Set(result.applied);

  const beforeOps = new Map(before.operators.map(o => [o.operatorID, o] as const));
  const afterOps = new Map(after.operators.map(o => [o.operatorID, o] as const));
  const beforeLinks = new Map(before.links.map(l => [l.linkID, l] as const));
  const afterLinks = new Map(after.links.map(l => [l.linkID, l] as const));

  const operators: Record<string, PreviewItem> = {};
  const links: Record<string, PreviewItem> = {};
  const ghostOperators: OperatorPredicate[] = [];
  const ghostLinks: OperatorLink[] = [];

  for (const [id, op] of afterOps) {
    const prev = beforeOps.get(id);
    if (!prev) {
      operators[id] = { kind: "added", rationales: [], changes: [] };
      ghostOperators.push(op);
      continue;
    }
    const changes = propertyChanges(prev, op);
    if (changes.length > 0) operators[id] = { kind: "modified", rationales: [], changes };
  }
  for (const id of beforeOps.keys()) {
    if (!afterOps.has(id)) operators[id] = { kind: "removed", rationales: [], changes: [] };
  }

  for (const [id, link] of afterLinks) {
    if (!beforeLinks.has(id)) {
      links[id] = { kind: "added", rationales: [], changes: [] };
      ghostLinks.push(link);
    }
  }
  for (const id of beforeLinks.keys()) {
    if (!afterLinks.has(id)) links[id] = { kind: "removed", rationales: [], changes: [] };
  }

  const attach = (map: Record<string, PreviewItem>, id: string, text: string) => {
    const item = map[id];
    if (item && !item.rationales.includes(text)) item.rationales.push(text);
  };
  for (const cmd of commands) {
    const text = cmd.rationale.trim();
    if (!applied.has(cmd.id) || text === "") continue;
    switch (cmd.op) {
      case "addOperator":
        attach(operators, cmd.operator.operatorID, text);
        break;
      case "removeOperator":
        attach(operators, cmd.operatorId, text);
        for (const l of before.links) {
          if (l.source.operatorID === cmd.operatorId || l.target.operatorID === cmd.operatorId) {
            attach(links, l.linkID, text);
          }
        }
        break;
      case "setProperties":
      case "renameOperator":
      case "setDisabled":
        attach(operators, cmd.operatorId, text);
        break;
      case "addLink":
        attach(links, cmd.link.linkID, text);
        break;
      case "removeLink":
        attach(links, cmd.linkId, text);
        break;
      case "annotate":
        break;
    }
  }

  return { content: after, operators, links, ghostOperators, ghostLinks, errors: result.errors };
}

export interface PreviewEdgeData extends Record<string, unknown> {
  kind: PreviewKind;
  rationale: string;
}

export type PreviewFlowEdge = Edge<PreviewEdgeData, "preview">;

/** Edge drawn for an added (dashed, animated) or removed (dashed red) link of the preview. */
export function toPreviewEdge(link: OperatorLink, item: PreviewItem): PreviewFlowEdge {
  return {
    id: link.linkID,
    source: link.source.operatorID,
    sourceHandle: link.source.portID,
    target: link.target.operatorID,
    targetHandle: link.target.portID,
    type: "preview",
    selectable: false,
    deletable: false,
    data: {
      kind: item.kind,
      rationale: item.rationales.join("\n") || (item.kind === "added" ? "Proposed link" : "Link will be removed"),
    },
  };
}

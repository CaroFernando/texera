import type { Edge } from "@xyflow/react";
import {
  EMPTY_WORKFLOW_CONTENT,
  applyCommands,
  canonicalJson,
  layoutAddedOperators,
  type Command,
  type OperatorLink,
  type OperatorPredicate,
  type Point,
  type WorkflowContent,
} from "@texera-v2/protocol";
import type { WorkflowGraph } from "./use-workflow-graph";
import type { MotionKind } from "./suggestion-motion";

/** Suggestion overlay (proposal not yet applied, or a live draft): what it adds, changes or removes. */
export type PreviewKind = "added" | "modified" | "removed";

export interface PreviewChange {
  label: string;
  /** Whole values (capped), for tooltips. */
  before: string;
  after: string;
  /** The part of each value that differs, with a little context ("…DESC…" → "…ASC…"), for the inline diff. */
  beforeShort: string;
  afterShort: string;
}

/**
 * Shortens two values to the part where they differ: common prefix and suffix are cut down to `context` characters
 * and replaced with "…". Values that fit in `max` are returned unchanged.
 */
export function focusDiff(before: string, after: string, max = 24, context = 6): [string, string] {
  if (before.length <= max && after.length <= max) return [before, after];
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let end = 0;
  while (
    end < before.length - start &&
    end < after.length - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  )
    end++;
  const cut = (v: string) => {
    const from = Math.max(0, start - context);
    const to = Math.min(v.length, v.length - end + context);
    const lead = from > 0 ? "…" : "";
    let body = v.slice(from, to);
    let trail = to < v.length ? "…" : "";
    // Lead and trail ellipses count toward `max`; the window is clipped (keeping its start) to fit.
    if (lead.length + body.length + trail.length > max) {
      body = body.slice(0, Math.max(0, max - lead.length - 1));
      trail = "…";
    }
    return `${lead}${body}${trail}`;
  };
  return [cut(before), cut(after)];
}

export interface PreviewItem {
  kind: PreviewKind;
  /** Rationales of the commands that touch this item (deduplicated, in command order). */
  rationales: string[];
  /** Property-level diff; only set for "modified" operators. */
  changes: PreviewChange[];
}

/** A pending proposal, or a live draft the agent is still writing. */
export interface CanvasSuggestion {
  /** Proposal id, or turn id for a live draft. */
  id: string;
  kind: "proposal" | "draft";
  /** Proposal number; null for drafts. */
  number: number | null;
  agentName: string;
  /** e.g. "from Ana's private chat"; null for group chats. */
  originLabel: string | null;
  commands: Command[];
  /** ISO time. Suggestions are applied oldest → newest. */
  createdAt: string;
}

/** Which suggestion an item is drawn for. When several touch the same item, the newest one wins. */
export interface SuggestionTag {
  suggestionId: string;
  draft: boolean;
  /** "#<number>" for a proposal, "drafting…" for a draft. */
  tag: string;
  agentName: string;
  originLabel: string | null;
  /** Older suggestions that also touch this item ("+N more suggestions"). */
  moreCount: number;
}

export type SuggestionItem = PreviewItem & SuggestionTag;

export interface GhostOperator {
  operator: OperatorPredicate;
  /** Free spot on the canvas (never on top of an existing operator or another ghost). */
  position: Point;
}

export interface SuggestionError {
  suggestionId: string;
  commandId: string;
  message: string;
}

export interface SuggestionPlan {
  /** Operators added, modified or removed, keyed by operator id. */
  operators: Record<string, SuggestionItem>;
  /** Links added or removed, keyed by link id. */
  links: Record<string, SuggestionItem>;
  /** Operators drawn as ghosts (added by a suggestion). */
  ghostOperators: GhostOperator[];
  /** Links drawn as ghosts (added by a suggestion). */
  ghostLinks: OperatorLink[];
  /** Commands that could not be applied. The rest of their suggestion is still drawn. */
  errors: SuggestionError[];
  /** Operator and link ids each suggestion touches, ghosts included (used by focus mode). */
  touched: Record<string, { operatorIds: string[]; linkIds: string[] }>;
}

const MAX_VALUE_LENGTH = 200;

/** Stringified property value, truncated for the diff. */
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
      const [beforeShort, afterShort] = focusDiff(formatPreviewValue(b, 2000), formatPreviewValue(a, 2000));
      out.push({
        label,
        before: formatPreviewValue(b, 400),
        after: formatPreviewValue(a, 400),
        beforeShort,
        afterShort,
      });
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

export function suggestionTag(s: CanvasSuggestion): string {
  return s.kind === "draft" || s.number === null ? "drafting…" : `#${s.number}`;
}

/** Oldest first. On a tie: proposals before drafts, then by id. */
export function sortSuggestions(list: CanvasSuggestion[]): CanvasSuggestion[] {
  return [...list].sort((a, b) => {
    const dt = Date.parse(a.createdAt) - Date.parse(b.createdAt);
    if (dt !== 0 && !Number.isNaN(dt)) return dt;
    if (a.kind !== b.kind) return a.kind === "proposal" ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

interface SingleDiff {
  operators: Map<string, PreviewItem>;
  links: Map<string, PreviewItem>;
  ghostOperators: GhostOperator[];
  ghostLinks: OperatorLink[];
  errors: { commandId: string; message: string }[];
}

/**
 * Diffs the live workflow against one suggestion's commands. Added operators are placed against `occupied`
 * (live content plus earlier ghosts), so they never sit on top of an existing operator or of each other.
 */
function diffSuggestion(live: WorkflowContent, occupied: WorkflowContent, commands: Command[]): SingleDiff {
  const laidOut = layoutAddedOperators(occupied, commands);
  const result = applyCommands(live, laidOut);
  const after = result.content;
  const applied = new Set(result.applied);

  const beforeOps = new Map(live.operators.map(o => [o.operatorID, o] as const));
  const afterOps = new Map(after.operators.map(o => [o.operatorID, o] as const));
  const beforeLinks = new Map(live.links.map(l => [l.linkID, l] as const));
  const afterLinks = new Map(after.links.map(l => [l.linkID, l] as const));

  const operators = new Map<string, PreviewItem>();
  const links = new Map<string, PreviewItem>();
  const ghostOperators: GhostOperator[] = [];
  const ghostLinks: OperatorLink[] = [];

  for (const [id, op] of afterOps) {
    const prev = beforeOps.get(id);
    if (!prev) {
      operators.set(id, { kind: "added", rationales: [], changes: [] });
      ghostOperators.push({ operator: op, position: after.operatorPositions[id] ?? { x: 0, y: 0 } });
      continue;
    }
    const changes = propertyChanges(prev, op);
    if (changes.length > 0) operators.set(id, { kind: "modified", rationales: [], changes });
  }
  for (const id of beforeOps.keys()) {
    if (!afterOps.has(id)) operators.set(id, { kind: "removed", rationales: [], changes: [] });
  }

  for (const [id, link] of afterLinks) {
    if (!beforeLinks.has(id)) {
      links.set(id, { kind: "added", rationales: [], changes: [] });
      ghostLinks.push(link);
    }
  }
  for (const id of beforeLinks.keys()) {
    if (!afterLinks.has(id)) links.set(id, { kind: "removed", rationales: [], changes: [] });
  }

  const attach = (map: Map<string, PreviewItem>, id: string, text: string) => {
    const item = map.get(id);
    if (item && !item.rationales.includes(text)) item.rationales.push(text);
  };
  for (const cmd of laidOut) {
    const text = cmd.rationale.trim();
    if (!applied.has(cmd.id) || text === "") continue;
    switch (cmd.op) {
      case "addOperator":
        attach(operators, cmd.operator.operatorID, text);
        break;
      case "removeOperator":
        attach(operators, cmd.operatorId, text);
        for (const l of live.links) {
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

  return { operators, links, ghostOperators, ghostLinks, errors: result.errors };
}

/**
 * Builds the suggestion overlay for the canvas. Each suggestion is applied to the LIVE content on its own (not
 * stacked on the others). Suggestions are laid out oldest → newest, so each ghost avoids the ghosts before it.
 */
export function buildSuggestions(live: WorkflowContent, suggestions: CanvasSuggestion[]): SuggestionPlan {
  const plan: SuggestionPlan = {
    operators: {},
    links: {},
    ghostOperators: [],
    ghostLinks: [],
    errors: [],
    touched: {},
  };
  const opTouches = new Map<string, number>();
  const linkTouches = new Map<string, number>();

  for (const s of sortSuggestions(suggestions)) {
    const occupied: WorkflowContent = {
      ...live,
      operators: [...live.operators, ...plan.ghostOperators.map(g => g.operator)],
      operatorPositions: {
        ...live.operatorPositions,
        ...Object.fromEntries(plan.ghostOperators.map(g => [g.operator.operatorID, g.position])),
      },
    };
    const diff = diffSuggestion(live, occupied, s.commands);
    const meta = {
      suggestionId: s.id,
      draft: s.kind === "draft",
      tag: suggestionTag(s),
      agentName: s.agentName,
      originLabel: s.originLabel,
    };

    for (const [id, item] of diff.operators) {
      // Sorted oldest first, so the count of earlier touches is what this (newer) suggestion adds on top of.
      const prior = opTouches.get(id) ?? 0;
      opTouches.set(id, prior + 1);
      plan.operators[id] = { ...item, ...meta, moreCount: prior };
    }
    for (const [id, item] of diff.links) {
      const prior = linkTouches.get(id) ?? 0;
      linkTouches.set(id, prior + 1);
      plan.links[id] = { ...item, ...meta, moreCount: prior };
    }
    for (const g of diff.ghostOperators) {
      plan.ghostOperators = plan.ghostOperators.filter(x => x.operator.operatorID !== g.operator.operatorID);
      plan.ghostOperators.push(g);
    }
    for (const l of diff.ghostLinks) {
      plan.ghostLinks = plan.ghostLinks.filter(x => x.linkID !== l.linkID);
      plan.ghostLinks.push(l);
    }
    plan.errors.push(...diff.errors.map(e => ({ suggestionId: s.id, ...e })));
    plan.touched[s.id] = { operatorIds: [...diff.operators.keys()], linkIds: [...diff.links.keys()] };
  }
  return plan;
}

export interface PreviewEdgeData extends Record<string, unknown> {
  kind: PreviewKind;
  rationale: string;
  /** Reasoning shown as an always-visible label on the link; null when an end operator already shows it. */
  reason: string | null;
  /** Live draft: the edge animates. */
  draft: boolean;
  /** Focus mode dims edges outside the focused suggestion. */
  dimmed: boolean;
  /** Click → open the suggestion. */
  onOpen?: () => void;
  /** Motion of this edge (see use-suggestion-motion.ts). */
  motion?: MotionKind;
}

export type PreviewFlowEdge = Edge<PreviewEdgeData, "preview">;

/** Edge drawn for an added (dashed, animated for drafts) or removed (dashed red) link of a suggestion. */
export function toPreviewEdge(
  link: OperatorLink,
  item: SuggestionItem,
  opts: { dimmed: boolean; onOpen?: () => void; motion?: MotionKind; endpointRationales?: string[] },
): PreviewFlowEdge {
  const shownOnEnds = new Set(opts.endpointRationales ?? []);
  const own = item.rationales.filter(r => !shownOnEnds.has(r));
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
      rationale: item.rationales.join("\n") || (item.kind === "added" ? "Suggested link" : "Link will be removed"),
      reason: opts.motion === "leave" || own.length === 0 ? null : own.join(" · "),
      draft: item.draft,
      dimmed: opts.dimmed,
      onOpen: opts.onOpen,
      motion: opts.motion,
    },
  };
}

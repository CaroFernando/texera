/*
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

import type { Command, OperatorLink, OperatorPredicate, Point } from "@texera-v2/protocol";
import type { SuggestionItem, SuggestionPlan } from "./preview-mapping";

/**
 * Pure logic behind the suggestion motion on the canvas: what is new, what is leaving, what just became real,
 * and when the camera follows the agent. The React side (use-suggestion-motion.ts, use-follow-agent.ts) stores
 * the results and renders them as classes. The agent tour lives in agent-tour.ts.
 */

/** Motion on one element. "enter" plays once per item; "leave" keeps a ghost briefly after it vanished. */
export type MotionKind = "enter" | "leave" | "materialize";

/** How long each motion stays attached to its element. Longer than the CSS animation, so it finishes first. */
export const ENTER_MS = 1000;
export const MATERIALIZE_MS = 700;
export const LEAVE_MS = 220;
/** Camera follow waits this long after the user last panned, zoomed or dragged. */
export const FOLLOW_PAUSE_MS = 5000;
/** A target this close to the viewport edge (px) counts as "needs the camera". */
export const FOLLOW_MARGIN_PX = 96;
/** Operator box size in flow coordinates (OperatorNode is 60x60). */
export const OPERATOR_SIZE = 60;

export interface GhostSnapshot {
  operator: OperatorPredicate;
  position: Point;
  item: SuggestionItem;
}

export interface LinkSnapshot {
  link: OperatorLink;
  item: SuggestionItem;
}

/** Key of an item in the "already animated" set. One suggestion draws each item once. */
export function motionKey(kind: "op" | "link", suggestionId: string, id: string): string {
  return `${kind}:${suggestionId}:${id}`;
}

/** Keys not seen before, in input order, without duplicates. Does not mutate `seen`. */
export function unseenKeys(seen: ReadonlySet<string>, keys: readonly string[]): string[] {
  const out: string[] = [];
  const taken = new Set<string>();
  for (const k of keys) {
    if (seen.has(k) || taken.has(k)) continue;
    taken.add(k);
    out.push(k);
  }
  return out;
}

export function ghostSnapshots(plan: SuggestionPlan | null): GhostSnapshot[] {
  if (!plan) return [];
  const out: GhostSnapshot[] = [];
  for (const g of plan.ghostOperators) {
    const item = plan.operators[g.operator.operatorID];
    if (item) out.push({ operator: g.operator, position: g.position, item });
  }
  return out;
}

export function ghostLinkSnapshots(plan: SuggestionPlan | null): LinkSnapshot[] {
  if (!plan) return [];
  const out: LinkSnapshot[] = [];
  for (const link of plan.ghostLinks) {
    const item = plan.links[link.linkID];
    if (item) out.push({ link, item });
  }
  return out;
}

/** Operators that were ghosts a moment ago and are real operators now (an accepted proposal keeps its ids). */
export function materializedOpIds(liveOpIds: Iterable<string>, prevGhostOpIds: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const id of liveOpIds) if (prevGhostOpIds.has(id)) out.push(id);
  return out;
}

/**
 * Snapshots that were drawn last time and are not drawn now, and did not become real items (those materialize
 * instead). They keep being drawn, non-interactive, for LEAVE_MS.
 */
export function leavingItems<T>(
  previous: readonly T[],
  idOf: (item: T) => string,
  currentIds: ReadonlySet<string>,
  liveIds: ReadonlySet<string>,
): T[] {
  return previous.filter(p => {
    const id = idOf(p);
    return !currentIds.has(id) && !liveIds.has(id);
  });
}

/** The operator (or link target) a single command is about, or null when it has no place on the canvas. */
export function commandTargetOpId(cmd: Command): string | null {
  switch (cmd.op) {
    case "addOperator":
      return cmd.operator.operatorID;
    case "removeOperator":
    case "setProperties":
    case "renameOperator":
    case "setDisabled":
      return cmd.operatorId;
    case "addLink":
      return cmd.link.target.operatorID;
    default:
      return null;
  }
}

export interface BadgeTarget {
  /** Operator id the badge points at. */
  id: string;
  /** Flow coordinates of the operator's top-left corner. */
  x: number;
  y: number;
}

export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

/** True when the operator at flow point `p` is drawn inside the viewport, at least `margin` px from its edges. */
export function isComfortablyVisible(
  p: Point,
  viewport: Viewport,
  size: { width: number; height: number },
  margin = FOLLOW_MARGIN_PX,
): boolean {
  const sx = p.x * viewport.zoom + viewport.x;
  const sy = p.y * viewport.zoom + viewport.y;
  const side = OPERATOR_SIZE * viewport.zoom;
  return sx >= margin && sy >= margin && sx + side <= size.width - margin && sy + side <= size.height - margin;
}

export interface FollowInput {
  enabled: boolean;
  targetId: string | null;
  /** The target the camera last went to (or saw comfortably in view). */
  followedId: string | null;
  comfortablyVisible: boolean;
  /** Milliseconds since the user last panned, zoomed or dragged; Infinity when never. */
  msSinceUserMove: number;
}

/** Follow only when the target changed, is not comfortably in view, and the user has been idle for a while. */
export function shouldFollow(input: FollowInput): boolean {
  if (!input.enabled || input.targetId === null) return false;
  if (input.targetId === input.followedId) return false;
  if (input.comfortablyVisible) return false;
  return input.msSinceUserMove >= FOLLOW_PAUSE_MS;
}

/* ---- Element motion: state and steps ---- */

/** A timer to run after a motion step: clears the given ids from the motion state. */
export interface PendingClear {
  ms: number;
  nodes: string[];
  edges: string[];
  leavingGhostIds: string[];
  leavingLinkIds: string[];
}

export interface MotionState {
  /** The plan and live ids the state was last computed from (undefined before the first step). */
  plan: SuggestionPlan | null | undefined;
  liveOpIds: ReadonlySet<string> | null;
  liveLinkIds: ReadonlySet<string> | null;
  prevGhosts: GhostSnapshot[];
  prevLinks: LinkSnapshot[];
  /** Motion keys already played. Never cleared: an item plays once. */
  seen: Record<string, true>;
  nodes: Record<string, MotionKind>;
  edges: Record<string, MotionKind>;
  leavingGhosts: GhostSnapshot[];
  leavingLinks: LinkSnapshot[];
  pending: PendingClear[];
}

export function initialMotion(): MotionState {
  return {
    plan: undefined,
    liveOpIds: null,
    liveLinkIds: null,
    prevGhosts: [],
    prevLinks: [],
    seen: {},
    nodes: {},
    edges: {},
    leavingGhosts: [],
    leavingLinks: [],
    pending: [],
  };
}

function withoutKeys<T>(record: Record<string, T>, keys: readonly string[]): Record<string, T> {
  if (keys.length === 0) return record;
  const out = { ...record };
  for (const k of keys) delete out[k];
  return out;
}

const NO_NODES: Record<string, MotionKind> = {};
const NO_EDGES: Record<string, MotionKind> = {};
const NO_PENDING: PendingClear[] = [];
const NO_GHOSTS: GhostSnapshot[] = [];
const NO_LINKS: LinkSnapshot[] = [];

/**
 * One motion step for a new plan or live doc. Pure: the caller stores the result. Items new to the state get
 * "enter", unless their suggestion was pending when the suggestions first loaded (`baselineIds`). Ghosts that became
 * live get "materialize"; ghosts that vanished are kept as leaving. Under reduced motion the state is reset.
 * Unchanged parts keep their identity, so memoized consumers do not rebuild on unrelated steps (e.g. while dragging).
 */
export function stepSuggestionMotion(
  prev: MotionState,
  plan: SuggestionPlan | null,
  liveOpIds: ReadonlySet<string>,
  liveLinkIds: ReadonlySet<string>,
  reduced: boolean,
  baselineIds: ReadonlySet<string> | null = null,
): MotionState {
  const ghosts = ghostSnapshots(plan);
  const links = ghostLinkSnapshots(plan);
  const base = { plan, liveOpIds, liveLinkIds, prevGhosts: ghosts, prevLinks: links };
  if (reduced) {
    return {
      ...prev,
      ...base,
      nodes: NO_NODES,
      edges: NO_EDGES,
      leavingGhosts: NO_GHOSTS,
      leavingLinks: NO_LINKS,
      pending: NO_PENDING,
    };
  }

  const ghostOpIds = new Set(ghosts.map(g => g.operator.operatorID));
  const ghostLinkIds = new Set(links.map(l => l.link.linkID));
  const materialized = materializedOpIds(liveOpIds, new Set(prev.prevGhosts.map(g => g.operator.operatorID)));
  const leavingG = leavingItems(prev.prevGhosts, g => g.operator.operatorID, ghostOpIds, liveOpIds);
  const leavingL = leavingItems(prev.prevLinks, l => l.link.linkID, ghostLinkIds, liveLinkIds);

  // Keys of the items in the plan. Keys of items no longer in the plan are dropped (bounded growth).
  const enterNodes: Record<string, MotionKind> = {};
  const enterEdges: Record<string, MotionKind> = {};
  const seenNext: Record<string, true> = {};
  let newKeys = 0;
  const visit = (kind: "op" | "link", items: Record<string, SuggestionItem>, enter: Record<string, MotionKind>) => {
    for (const [id, item] of Object.entries(items)) {
      const key = motionKey(kind, item.suggestionId, id);
      seenNext[key] = true;
      if (prev.seen[key]) continue;
      newKeys++;
      if (baselineIds?.has(item.suggestionId)) continue;
      enter[id] = "enter";
    }
  };
  visit("op", plan?.operators ?? {}, enterNodes);
  visit("link", plan?.links ?? {}, enterEdges);
  const seen = newKeys > 0 || Object.keys(prev.seen).length !== Object.keys(seenNext).length ? seenNext : prev.seen;

  const matNodes: Record<string, MotionKind> = {};
  for (const id of materialized) matNodes[id] = "materialize";
  const enteredIds = Object.keys(enterNodes);
  const enteredEdgeIds = Object.keys(enterEdges);
  const leavingNodeIds = leavingG.map(g => g.operator.operatorID);
  const leavingEdgeIds = leavingL.map(l => l.link.linkID);

  const pending: PendingClear[] = [];
  if (enteredIds.length + enteredEdgeIds.length > 0) {
    pending.push({ ms: ENTER_MS, nodes: enteredIds, edges: enteredEdgeIds, leavingGhostIds: [], leavingLinkIds: [] });
  }
  if (materialized.length > 0) {
    pending.push({ ms: MATERIALIZE_MS, nodes: materialized, edges: [], leavingGhostIds: [], leavingLinkIds: [] });
  }
  if (leavingNodeIds.length + leavingEdgeIds.length > 0) {
    pending.push({
      ms: LEAVE_MS,
      nodes: [],
      edges: [],
      leavingGhostIds: leavingNodeIds,
      leavingLinkIds: leavingEdgeIds,
    });
  }

  // Leaving entries that are drawn again (same id back in the plan or live) are no longer leaving.
  const keptGhosts = prev.leavingGhosts.filter(g => {
    const id = g.operator.operatorID;
    return !ghostOpIds.has(id) && !liveOpIds.has(id) && !leavingNodeIds.includes(id);
  });
  const keptLinks = prev.leavingLinks.filter(l => {
    const id = l.link.linkID;
    return !ghostLinkIds.has(id) && !liveLinkIds.has(id) && !leavingEdgeIds.includes(id);
  });
  const sameGhosts = leavingG.length === 0 && keptGhosts.length === prev.leavingGhosts.length;
  const sameLinks = leavingL.length === 0 && keptLinks.length === prev.leavingLinks.length;

  return {
    ...prev,
    ...base,
    seen,
    nodes: enteredIds.length + materialized.length > 0 ? { ...prev.nodes, ...enterNodes, ...matNodes } : prev.nodes,
    edges: enteredEdgeIds.length > 0 ? { ...prev.edges, ...enterEdges } : prev.edges,
    leavingGhosts: sameGhosts ? prev.leavingGhosts : [...keptGhosts, ...leavingG],
    leavingLinks: sameLinks ? prev.leavingLinks : [...keptLinks, ...leavingL],
    pending: pending.length > 0 ? pending : NO_PENDING,
  };
}

/** Applies a finished timer: clears the ids it covers. Returns the same state when nothing is left to clear. */
export function applyClear(cur: MotionState, p: PendingClear): MotionState {
  return {
    ...cur,
    nodes: withoutKeys(cur.nodes, p.nodes),
    edges: withoutKeys(cur.edges, p.edges),
    leavingGhosts: cur.leavingGhosts.filter(g => !p.leavingGhostIds.includes(g.operator.operatorID)),
    leavingLinks: cur.leavingLinks.filter(l => !p.leavingLinkIds.includes(l.link.linkID)),
  };
}

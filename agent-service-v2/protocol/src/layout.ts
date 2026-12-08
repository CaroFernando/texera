/**
 * Placement of operators a proposal adds, so they never sit on top of existing operators or of each other.
 * Pure and deterministic: used when the agent drafts, again when a proposal is accepted (the canvas may have changed
 * since), and by the canvas preview.
 */
import type { Point } from "./graph";
import type { Command } from "./commands";
import type { WorkflowContent } from "./workflow";

/** Footprint of one operator on the canvas, including its label and stat chip below the icon. */
export const NODE_BOX = { width: 180, height: 150 } as const;
/** Horizontal step from an upstream operator to the one it feeds, and the vertical step between rows. */
export const LAYOUT_STEP = { x: 260, y: 170 } as const;

interface Box {
  x: number;
  y: number;
}

const overlaps = (a: Box, b: Box) => Math.abs(a.x - b.x) < NODE_BOX.width && Math.abs(a.y - b.y) < NODE_BOX.height;

/** Candidate spots around `start`: the spot itself, then rows below and above, then the next columns to the right. */
function* candidates(start: Point): Generator<Point> {
  for (let col = 0; col < 12; col++) {
    const x = start.x + col * LAYOUT_STEP.x;
    yield { x, y: start.y };
    for (let k = 1; k <= 8; k++) {
      yield { x, y: start.y + k * LAYOUT_STEP.y };
      yield { x, y: start.y - k * LAYOUT_STEP.y };
    }
  }
}

/** The first free spot near `preferred`. */
export function freeSpot(preferred: Point, occupied: Box[]): Point {
  for (const c of candidates(preferred)) {
    if (!occupied.some(o => overlaps(c, o))) return c;
  }
  return preferred;
}

/**
 * Returns the commands with every `addOperator` position moved to a free spot:
 * - preferred spot: one step right of the operator that links into it (existing or added earlier in the list), else
 *   the position the command already has;
 * - never overlapping operators that stay on the canvas, nor operators added before it.
 * Other commands are returned unchanged (same objects).
 */
export function layoutAddedOperators(content: WorkflowContent, commands: Command[]): Command[] {
  const removed = new Set(commands.flatMap(c => (c.op === "removeOperator" ? [c.operatorId] : [])));
  const positions = new Map<string, Point>();
  for (const op of content.operators) {
    const p = content.operatorPositions[op.operatorID];
    if (p && !removed.has(op.operatorID)) positions.set(op.operatorID, p);
  }
  const occupied: Box[] = [...positions.values()].map(p => ({ x: p.x, y: p.y }));
  // Upstream operator of each added operator, from the link commands in the same proposal.
  const upstreamOf = new Map<string, string>();
  for (const c of commands) {
    if (c.op === "addLink" && !upstreamOf.has(c.link.target.operatorID)) {
      upstreamOf.set(c.link.target.operatorID, c.link.source.operatorID);
    }
  }
  return commands.map(c => {
    if (c.op !== "addOperator") return c;
    const id = c.operator.operatorID;
    const upstream = upstreamOf.get(id);
    const from = upstream ? positions.get(upstream) : undefined;
    const preferred = from ? { x: from.x + LAYOUT_STEP.x, y: from.y } : c.position;
    const spot = freeSpot(preferred, occupied);
    occupied.push(spot);
    positions.set(id, spot);
    return spot.x === c.position.x && spot.y === c.position.y ? c : { ...c, position: spot };
  });
}

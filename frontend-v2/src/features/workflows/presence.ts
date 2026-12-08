import type { Point } from "@texera-v2/protocol";
import type { RemoteCursor } from "@/features/canvas/WorkflowCanvas";
import type { Peer } from "@/features/collab/useCollabDoc";

/** Remote selections keyed by operator id, for the canvas outlines. */
export function remoteSelectionsOf(peers: Peer[]): Record<string, { name: string; color: string }[]> {
  const out: Record<string, { name: string; color: string }[]> = {};
  for (const p of peers) {
    for (const id of p.selection) (out[id] ??= []).push({ name: p.user.name, color: p.user.color });
  }
  return out;
}

export function remoteCursorsOf(peers: Peer[]): RemoteCursor[] {
  return peers
    .filter(p => p.cursor)
    .map(p => ({ id: String(p.clientId), name: p.user.name, color: p.user.color, x: p.cursor!.x, y: p.cursor!.y }));
}

/** Where a clicked (not dragged) catalog operator lands: a cascade so new nodes don't stack exactly. */
export function nextDropPosition(existing: number): Point {
  return { x: 120 + (existing % 6) * 40, y: 120 + (existing % 6) * 40 };
}

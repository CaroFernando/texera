import type { Point } from "./graph";

/** Hocuspocus document name for a workflow room. */
export const collabRoomName = (wid: number) => `wf:${wid}`;

/** Parses "wf:<wid>" into the workflow id, or null. */
export function parseCollabRoomName(name: string): number | null {
  const m = /^wf:([1-9]\d*)$/.exec(name);
  return m ? Number(m[1]) : null;
}

/** WebSocket path of the collaboration server (same origin, proxied to agent-service-v2). */
export const COLLAB_PATH = "/api/v2/collab";

/** Per-connection awareness state (presence). */
export interface PresenceState {
  user: { uid: number; name: string; color: string };
  /** canvas (flow) coordinates; absent when the pointer is off the canvas */
  cursor?: Point | null;
  /** selected operator IDs */
  selection: string[];
  /** operator whose properties the user is editing */
  editing?: string | null;
}

/** A recorded edit (GET /api/v2/workflows/:wid/changes). */
export interface ChangeEventDto {
  id: number;
  wid: number;
  authorKind: "user" | "agent" | "system";
  authorUid: number | null;
  authorName: string | null;
  op: string;
  entityId: string | null;
  before: unknown;
  after: unknown;
  createdAt: string;
}

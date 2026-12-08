import type { ChangeEventDto } from "@texera-v2/protocol";
import type { ChangeStore } from "../ledger/store";
import { clip, portRef } from "./workflow-view";

export const CHANGE_PAGE = 500;
const MAX_PAGES = 200;

/**
 * The newest `keep` change events after `sinceId`, oldest first. Pages through the ledger, so it reads the
 * whole tail; that is fine for a prototype, and a `latest`-style query would be the next step.
 */
export async function recentChanges(
  ledger: ChangeStore,
  wid: number,
  sinceId: number,
  keep: number,
): Promise<ChangeEventDto[]> {
  const kept: ChangeEventDto[] = [];
  let cursor = sinceId;
  for (let page = 0; page < MAX_PAGES; page++) {
    const batch = await ledger.list(wid, cursor, CHANGE_PAGE);
    if (batch.length === 0) break;
    kept.push(...batch);
    if (kept.length > keep) kept.splice(0, kept.length - keep);
    cursor = batch[batch.length - 1].id;
    if (batch.length < CHANGE_PAGE) break;
  }
  return kept;
}

/** Moves are noise for the agent: positions change constantly and rarely matter. */
export const isInteresting = (c: ChangeEventDto) => c.op !== "moveOperator";

const short = (value: unknown) => clip(JSON.stringify(value) ?? "", 120);

function opName(c: ChangeEventDto, names: Map<string, string>): string {
  if (c.entityId && names.has(c.entityId)) return names.get(c.entityId) ?? c.entityId;
  const side = (c.after ?? c.before) as { customDisplayName?: string; operatorType?: string } | null;
  return side?.customDisplayName || side?.operatorType || c.entityId || "an operator";
}

/** One line per change, e.g. "Ana changed Filter predicate: "a > 1" → "a > 2"". */
export function renderChange(c: ChangeEventDto, names: Map<string, string>): string {
  const who = c.authorName ?? (c.authorKind === "agent" ? "the agent" : "someone");
  const before = (c.before ?? {}) as Record<string, unknown>;
  const after = (c.after ?? {}) as Record<string, unknown>;
  switch (c.op) {
    case "addOperator":
      return `${who} added ${opName(c, names)}`;
    case "removeOperator":
      return `${who} removed ${opName(c, names)}`;
    case "addLink": {
      const link = after as {
        source?: { operatorID: string; portID: string };
        target?: { operatorID: string; portID: string };
      };
      return link.source && link.target
        ? `${who} connected ${portRef(link.source)} → ${portRef(link.target)}`
        : `${who} added a link`;
    }
    case "removeLink":
      return `${who} removed a link`;
    case "setProperties": {
      const keys = Object.keys(after).length > 0 ? Object.keys(after) : Object.keys(before);
      const detail = keys.map(k => `${k}: ${short(before[k])} → ${short(after[k])}`).join("; ");
      return `${who} changed ${opName(c, names)} ${detail}`.trim();
    }
    case "renameOperator":
      return `${who} renamed ${short(before)} → ${short(after)}`;
    case "toggleOperator":
      return `${who} ${after.isDisabled ? "disabled" : "enabled"} ${opName(c, names)}`;
    case "setSettings":
      return `${who} changed the workflow settings`;
    default:
      return `${who} ${c.op} ${c.entityId ?? ""}`.trim();
  }
}

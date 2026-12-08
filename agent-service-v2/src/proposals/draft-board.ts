import { workflowTopic, type AgentDraft } from "@texera-v2/protocol";
import type { EventHub } from "../events/hub";
import type { DraftBoard } from "./port";

export interface DraftBoardDeps {
  hub: Pick<EventHub, "publish">;
  now?: () => Date;
  /** Minimum gap between two `draft.updated` frames of one turn. Default 300 ms. */
  throttleMs?: number;
  /** Where publish failures are reported (a failing frame never throws out of the board, nor out of a timer). */
  onError?: (err: unknown) => void;
}

/** How many cleared turns are remembered, so a late update of a finished turn never brings its draft back. */
const CLEARED_MEMORY = 1000;

interface Slot {
  wid: number;
  turnId: string;
  /** Latest draft; always the one a frame sends next. */
  draft: AgentDraft;
  /** Epoch ms of the last `draft.updated` frame of this turn, or null before the first one. */
  lastSentAt: number | null;
  /** Trailing timer that sends the latest draft once the throttle window ends. */
  timer: ReturnType<typeof setTimeout> | null;
}

const keyOf = (wid: number, turnId: string) => `${wid}\u0000${turnId}`;

/**
 * In-memory live drafts of running agent turns (task P1). `update` keeps the latest draft at once and publishes it with
 * a per-turn trailing throttle: the first update goes out immediately, later ones within `throttleMs` coalesce into one
 * frame carrying the latest draft at the end of the window.
 */
export function createDraftBoard(deps: DraftBoardDeps): DraftBoard {
  const throttleMs = deps.throttleMs ?? 300;
  const now = deps.now ?? (() => new Date());
  const slots = new Map<string, Slot>();
  const cleared = new Set<string>();

  function publish(wid: number, frame: Parameters<EventHub["publish"]>[1]) {
    try {
      deps.hub.publish(workflowTopic(wid), frame);
    } catch (err) {
      deps.onError?.(err);
    }
  }

  function send(slot: Slot) {
    slot.lastSentAt = now().getTime();
    publish(slot.wid, { type: "draft.updated", topic: workflowTopic(slot.wid), draft: slot.draft });
  }

  return {
    update(draft) {
      const key = keyOf(draft.wid, draft.turnId);
      // A finished turn's draft never comes back (an edit that lands after the turn ended).
      if (cleared.has(key)) return;
      const previous = slots.get(key);
      // startedAt stays the first update's time, so concurrent drafts keep a stable order on the canvas.
      const copy = {
        ...structuredClone(draft),
        startedAt: previous?.draft.startedAt ?? draft.startedAt ?? draft.updatedAt,
      };
      const slot = previous ?? {
        wid: draft.wid,
        turnId: draft.turnId,
        draft: copy,
        lastSentAt: null,
        timer: null,
      };
      slot.draft = copy;
      slots.set(key, slot);

      const t = now().getTime();
      if (slot.timer === null && (slot.lastSentAt === null || t - slot.lastSentAt >= throttleMs)) {
        send(slot);
        return;
      }
      if (slot.timer === null) {
        const wait = Math.max(0, (slot.lastSentAt ?? t) + throttleMs - t);
        slot.timer = setTimeout(() => {
          slot.timer = null;
          // The turn may have been cleared while the timer was pending; clear() cancels it, this is a guard.
          if (slots.get(key) === slot) send(slot);
        }, wait);
      }
    },

    clear(wid, turnId) {
      const key = keyOf(wid, turnId);
      cleared.add(key);
      if (cleared.size > CLEARED_MEMORY) cleared.delete(cleared.values().next().value!);
      const slot = slots.get(key);
      if (!slot) return;
      if (slot.timer !== null) clearTimeout(slot.timer);
      slots.delete(key);
      publish(wid, { type: "draft.cleared", topic: workflowTopic(wid), wid, turnId });
    },

    list(wid) {
      return [...slots.values()]
        .filter(s => s.wid === wid)
        .map(s => structuredClone(s.draft))
        .sort((a, b) => Date.parse(a.startedAt ?? a.updatedAt) - Date.parse(b.startedAt ?? b.updatedAt));
    },
  };
}

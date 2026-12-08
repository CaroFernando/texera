import { useState } from "react";
import type { Message } from "@texera-v2/protocol";

interface ArrivalState {
  /** The messages array this state was derived from. */
  messages: Message[] | null;
  ids: Set<string>;
  /** Ids that arrived by being appended after the first render. Never removed, so animations are not cut short. */
  arrived: Set<string>;
}

/**
 * Tells which messages arrived by being appended after the list was first rendered, so their rows can animate in
 * once. The initial page and older pages prepended later are not arrivals. Once marked, an id stays marked, so a
 * re-render or a streamed update does not replay or cut the animation.
 */
export function useArrivals(messages: Message[]): (id: string) => boolean {
  const [state, setState] = useState<ArrivalState>({ messages: null, ids: new Set(), arrived: new Set() });
  let current = state;
  if (state.messages !== messages) {
    const arrived = new Set(state.arrived);
    if (state.messages !== null) {
      const prev = state.ids;
      let lastSeenIndex = -1;
      messages.forEach((m, i) => {
        if (prev.has(m.id)) lastSeenIndex = i;
      });
      // Unseen messages count as new only when they extend the list at the end. A list replaced wholesale
      // (another channel) is not an arrival.
      if (lastSeenIndex >= 0 || prev.size === 0) {
        messages.forEach((m, i) => {
          if (i > lastSeenIndex && !prev.has(m.id)) arrived.add(m.id);
        });
      }
    }
    current = { messages, ids: new Set(messages.map(m => m.id)), arrived };
    setState(current);
  }
  const { arrived } = current;
  return id => arrived.has(id);
}

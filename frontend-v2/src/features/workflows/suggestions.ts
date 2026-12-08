/**
 * Canvas suggestions (task P1): every pending proposal and every live agent draft of the workflow, as the canvas
 * draws them, plus the per-user "Hide suggestions" preference.
 */
import type { ProposalOrigin, WorkflowAgentState } from "@texera-v2/protocol";
import { useCallback, useState } from "react";
import type { CanvasSuggestion } from "@/features/canvas/preview-mapping";

/** "from your private chat", "from Ana's private chat", or null for group chats. */
export function originLabel(
  origin: ProposalOrigin | undefined,
  meName: string | null,
  meUid?: number | null,
): string | null {
  if (!origin || origin.chatVisibility !== "private") return null;
  // The uid decides when it is known (two people can share a display name); older proposals only have the name.
  const mine =
    origin.ownerUid != null && meUid != null
      ? origin.ownerUid === meUid
      : meName !== null && origin.ownerName === meName;
  if (mine) return "from your private chat";
  return origin.ownerName ? `from ${origin.ownerName}'s private chat` : "from a private chat";
}

export function toCanvasSuggestions(
  state: WorkflowAgentState | undefined,
  meName: string | null,
  meUid?: number | null,
): CanvasSuggestion[] {
  if (!state) return [];
  const out: CanvasSuggestion[] = [];
  const proposalTurns = new Set<string>();
  for (const p of state.proposals) {
    // Any proposal of a turn (also one applied at once in auto mode) replaces that turn's draft.
    proposalTurns.add(p.turnId);
    if (p.status !== "pending") continue;
    out.push({
      id: p.id,
      kind: "proposal",
      number: p.number,
      agentName: p.agent.name,
      originLabel: originLabel(p.origin, meName, meUid),
      commands: p.commands,
      createdAt: p.createdAt,
    });
  }
  for (const d of state.drafts ?? []) {
    // A turn whose proposal already arrived is drawn as the proposal.
    if (proposalTurns.has(d.turnId) || d.commands.length === 0) continue;
    out.push({
      id: d.turnId,
      kind: "draft",
      number: null,
      agentName: d.agent.name,
      originLabel: originLabel(d.origin, meName, meUid),
      commands: d.commands,
      // First-seen time, so two concurrent drafts keep their order (and ghost layout) between frames.
      createdAt: d.startedAt ?? d.updatedAt,
    });
  }
  return out;
}

export const hideSuggestionsKey = (uid: number, wid: number) => `tx2.hideSuggestions.${uid}.${wid}`;

/** "Hide suggestions" toggle, persisted per user per workflow in localStorage. */
export function useHideSuggestions(uid: number, wid: number): [boolean, (hide: boolean) => void] {
  return usePersistedFlag(hideSuggestionsKey(uid, wid));
}

export const followAgentKey = (uid: number, wid: number) => `tx2.followAgent.${uid}.${wid}`;

/** "Follow Texera" toggle (camera follows the agent's edits), off by default, persisted per user per workflow. */
export function useFollowAgent(uid: number, wid: number): [boolean, (on: boolean) => void] {
  return usePersistedFlag(followAgentKey(uid, wid));
}

function usePersistedFlag(key: string): [boolean, (on: boolean) => void] {
  const read = () => {
    try {
      return localStorage.getItem(key) === "1";
    } catch {
      return false;
    }
  };
  const [state, setState] = useState<{ key: string; on: boolean }>(() => ({ key, on: read() }));
  const on = state.key === key ? state.on : read();
  const set = useCallback(
    (next: boolean) => {
      setState({ key, on: next });
      try {
        if (next) localStorage.setItem(key, "1");
        else localStorage.removeItem(key);
      } catch {
        // Storage unavailable: the toggle still works for this session.
      }
    },
    [key],
  );
  return [on, set];
}

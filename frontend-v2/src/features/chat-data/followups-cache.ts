import type { QueryClient } from "@tanstack/react-query";
import { type FollowUp, type FollowUpFrame, isFollowUpOpen } from "@texera-v2/protocol";

/** Follow-up list of a chat: `["v2", "followups", chatId]`. The bare prefix patches every cached chat. */
export const followUpListsKey = ["v2", "followups"] as const;

export function followUpsKey(chatId: string) {
  return [...followUpListsKey, chatId] as const;
}

/**
 * Inserts or replaces `f` by id, keeping the list newest first (by createdAt, stable for ties).
 * Never duplicates an id. Pure.
 */
export function upsertFollowUp(list: readonly FollowUp[], f: FollowUp): FollowUp[] {
  const without = list.filter(x => x.id !== f.id);
  const next = [f, ...without];
  return next
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      if (a.row.createdAt === b.row.createdAt) return a.index - b.index;
      return a.row.createdAt < b.row.createdAt ? 1 : -1;
    })
    .map(({ row }) => row);
}

/** Follow-ups still waiting to run, in list order. */
export function pendingFollowUps(list: readonly FollowUp[]): FollowUp[] {
  return list.filter(f => isFollowUpOpen(f.status));
}

export function followUpById(list: readonly FollowUp[], id: string): FollowUp | undefined {
  return list.find(f => f.id === id);
}

/**
 * Applies a followup.created / followup.updated frame to the cached list of its chat. A chat whose list is not
 * loaded is left alone; it is fetched when first needed.
 */
export function applyFollowUpFrame(qc: QueryClient, frame: FollowUpFrame): void {
  const f = frame.followUp;
  qc.setQueriesData<FollowUp[]>({ queryKey: followUpsKey(f.chatId) }, list => (list ? upsertFollowUp(list, f) : list));
}

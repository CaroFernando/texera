import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { FollowUp } from "@texera-v2/protocol";
import { cancelFollowUp, listFollowUps } from "@/lib/api/followups";
import { followUpById, followUpsKey, upsertFollowUp } from "./followups-cache";

/** Follow-ups of a chat (pending first in time order, newest first). Disabled when `chatId` is null. */
export function useFollowUps(chatId: string | null) {
  return useQuery({
    queryKey: followUpsKey(chatId ?? ""),
    queryFn: () => listFollowUps(chatId ?? ""),
    enabled: chatId !== null,
  });
}

/** One follow-up of a chat, read from its list (for the chip under an agent reply). */
export function useFollowUp(chatId: string | null, id: string | null): FollowUp | undefined {
  const { data } = useFollowUps(chatId);
  return useMemo(() => (id === null ? undefined : followUpById(data ?? [], id)), [data, id]);
}

/** Cancels a pending follow-up and writes the returned row into its chat's list. */
export function useCancelFollowUp() {
  const queryClient = useQueryClient();
  return useMutation<FollowUp, Error, string>({
    mutationFn: id => cancelFollowUp(id),
    onSuccess: row => {
      queryClient.setQueriesData<FollowUp[]>({ queryKey: followUpsKey(row.chatId) }, list =>
        list ? upsertFollowUp(list, row) : list,
      );
    },
  });
}

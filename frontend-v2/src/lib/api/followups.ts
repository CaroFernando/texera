import { FollowUpSchema, type FollowUp } from "@texera-v2/protocol";
import { z } from "zod";
import { apiFetch } from "./client";

const FollowUpsSchema = z.array(FollowUpSchema);

/**
 * Follow-ups of a chat: pending ones plus the 10 most recent finished, newest first.
 * 404 for a private chat of someone else.
 */
export function listFollowUps(chatId: string): Promise<FollowUp[]> {
  return apiFetch<FollowUp[]>(`/api/v2/chats/${encodeURIComponent(chatId)}/followups`, {
    schema: FollowUpsSchema,
  });
}

/** Cancels a pending follow-up. Returns the cancelled row. 404 unknown, 409 when it is no longer pending. */
export function cancelFollowUp(followUpId: string): Promise<FollowUp> {
  return apiFetch<FollowUp>(`/api/v2/followups/${encodeURIComponent(followUpId)}`, {
    method: "DELETE",
    schema: FollowUpSchema,
  });
}

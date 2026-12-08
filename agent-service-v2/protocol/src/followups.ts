/**
 * Scheduled follow-ups (spec 04 § Follow-ups, task P3): the agent schedules a later turn for itself
 * ("I'll check back in an hour"). Run-completion reports are separate (they start when a run ends).
 */
import { z } from "zod";

/** Bounds of `scheduleFollowUp({ seconds })`. */
export const FOLLOW_UP_MIN_SECONDS = 30;
export const FOLLOW_UP_MAX_SECONDS = 24 * 60 * 60;
/** Pending follow-ups allowed per chat. */
export const MAX_PENDING_FOLLOW_UPS = 5;
export const FOLLOW_UP_NOTE_MAX = 500;

/** pending → done (its turn started; the turn reply has the outcome) | cancelled | failed (login expired, restart, access lost). */
export const FollowUpStatusSchema = z.enum(["pending", "done", "cancelled", "failed"]);
export type FollowUpStatus = z.infer<typeof FollowUpStatusSchema>;

export const FollowUpSchema = z.object({
  id: z.string(),
  chatId: z.string(),
  wid: z.number().int(),
  /** Thread the follow-up reply goes to (null: the channel). */
  threadRootId: z.string().nullable(),
  /** The agent reply that scheduled it (its chip shows the follow-up). */
  messageId: z.string().nullable(),
  /** What the agent wrote for its future self, e.g. "Check whether the nightly dataset version arrived". */
  note: z.string().max(FOLLOW_UP_NOTE_MAX),
  dueAt: z.string(),
  status: FollowUpStatusSchema,
  /** The person whose message led to it; the follow-up runs with their access. */
  requestedBy: z.object({ uid: z.number().int(), name: z.string() }),
  agent: z.object({ handle: z.string(), name: z.string() }),
  /** Why it failed or who cancelled it, for the chip. */
  detail: z.string().nullable(),
  /** The turn the follow-up started, once it ran. */
  turnId: z.string().nullable(),
  createdAt: z.string(),
});
export type FollowUp = z.infer<typeof FollowUpSchema>;

export const isFollowUpOpen = (s: FollowUpStatus) => s === "pending";

/**
 * GET    /api/v2/chats/:id/followups → FollowUp[]  pending ones plus the 10 most recent finished, newest first
 *        (access = access to the chat, private chats owner only)
 * DELETE /api/v2/followups/:id        → 200 FollowUp (status "cancelled", detail "Cancelled by <name>") | 404 | 409 not pending
 * Any member who can see the chat may cancel. Archiving a chat cancels its pending follow-ups.
 */
export type FollowUpFrame = {
  type: "followup.created" | "followup.updated";
  /** chat:<chatId> */
  topic: string;
  followUp: FollowUp;
};

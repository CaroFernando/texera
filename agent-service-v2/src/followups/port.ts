/**
 * Contracts between the follow-ups module (P3), the agent runner and the chat service.
 */
import type { FollowUp } from "@texera-v2/protocol";

/** A schedule request the module refuses; `message` is shown to the model as the tool result. */
export class FollowUpRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FollowUpRefused";
  }
}

export interface ScheduleFollowUpInput {
  chatId: string;
  wid: number;
  /** Thread the follow-up reply goes to (the scheduling reply's thread, or the reply itself as root). */
  threadRootId: string | null;
  /** The agent reply that scheduled it. */
  messageId: string;
  sourceTurnId: string;
  note: string;
  /** FOLLOW_UP_MIN_SECONDS..FOLLOW_UP_MAX_SECONDS (else FollowUpRefused). */
  seconds: number;
  requestedBy: { uid: number; name: string };
  agent: { handle: string; name: string };
  /** The requester's token, kept in memory until the follow-up runs. Never stored. */
  token: string;
}

/** What the runner uses (scheduleFollowUp tool). Implemented by src/followups/service.ts. */
export interface FollowUpPort {
  /** Throws FollowUpRefused for bad seconds, an empty/long note, an archived chat or > MAX_PENDING_FOLLOW_UPS pending. */
  schedule(input: ScheduleFollowUpInput): Promise<FollowUp>;
}

/** What the follow-ups module uses to start the turn when one is due. Implemented by the agent runner. */
export interface FollowUpTurnStarter {
  /** Schedules the agent turn for a due follow-up; resolves with its turn id. */
  runFollowUp(followUp: FollowUp, token: string): Promise<string>;
}

import { tool, type ToolSet } from "ai";
import { z } from "zod";
import { FOLLOW_UP_MAX_SECONDS, FOLLOW_UP_MIN_SECONDS, FOLLOW_UP_NOTE_MAX, type FollowUp } from "@texera-v2/protocol";
import { FollowUpRefused, type FollowUpPort } from "../followups/port";
import type { StepInfo, Toolkit } from "./tools";

export interface FollowUpToolDeps {
  port: FollowUpPort;
  chatId: string;
  wid: number;
  /** Thread the follow-up reply goes to: the scheduling reply's thread, or the reply itself as root. */
  threadRootId: string | null;
  /** The agent reply that scheduled it. */
  messageId: string;
  sourceTurnId: string;
  /** The person whose message led to the turn; the follow-up runs with their access. */
  requestedBy: { uid: number; name: string };
  agent: { handle: string; name: string };
  /** The requester's token, held in memory by the follow-ups module until the follow-up runs. */
  token: string;
  now?: () => Date;
  /** Called with the scheduled follow-up, so the runner can put its id on the reply. */
  onScheduled(followUp: FollowUp): void;
}

/** Seconds as a short human phrase: "45 s", "12 min", "1 h", "2 h 30 min". */
export function humanizeSeconds(seconds: number): string {
  if (seconds < 60) return `${seconds} s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min`;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return minutes === 0 ? `${hours} h` : `${hours} h ${minutes} min`;
}

/** An instant in the server's local time zone as ISO 8601 with its offset, e.g. 2026-12-08T15:30:00+01:00. */
export function localIso(date: Date): string {
  const pad = (n: number, width = 2) => String(n).padStart(width, "0");
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? "+" : "-";
  const abs = Math.abs(offset);
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
}

/**
 * scheduleFollowUp (P3): the agent asks to be run again later, for a check it cannot make now ("I'll look at the
 * results in an hour"). The module keeps the timer; when it is due, the agent starts a turn in the chat.
 */
export function createFollowUpToolkit(deps: FollowUpToolDeps): Toolkit {
  const now = deps.now ?? (() => new Date());
  const tools: ToolSet = {
    scheduleFollowUp: tool({
      description:
        "Schedule a later check on yourself. Use it when the person asks to be reminded or checked back on later, or when you are waiting for something that is not a workflow run. Run results already come back automatically, so don't use it for those. When it is due, you get a turn in this chat with your note.",
      inputSchema: z.object({
        seconds: z
          .number()
          .int()
          .min(FOLLOW_UP_MIN_SECONDS)
          .max(FOLLOW_UP_MAX_SECONDS)
          .describe(`How long to wait, in seconds (${FOLLOW_UP_MIN_SECONDS} to ${FOLLOW_UP_MAX_SECONDS}).`),
        note: z
          .string()
          .trim()
          .min(1)
          .max(FOLLOW_UP_NOTE_MAX)
          .describe("What to do when it fires, written for yourself: what to look at and what to report."),
      }),
      execute: async ({ seconds, note }) => {
        try {
          const followUp = await deps.port.schedule({
            chatId: deps.chatId,
            wid: deps.wid,
            threadRootId: deps.threadRootId,
            messageId: deps.messageId,
            sourceTurnId: deps.sourceTurnId,
            note,
            seconds,
            requestedBy: deps.requestedBy,
            agent: deps.agent,
            token: deps.token,
          });
          deps.onScheduled(followUp);
          const due = new Date(followUp.dueAt);
          const when = localIso(Number.isNaN(due.getTime()) ? new Date(now().getTime() + seconds * 1000) : due);
          const humanized = humanizeSeconds(seconds);
          return {
            ok: true,
            followUpId: followUp.id,
            message: `Scheduled follow-up for ${when} (in ${humanized}). Tell the people in the chat when you will check back.`,
            step: { label: `Scheduled a follow-up in ${humanized}` },
          };
        } catch (err) {
          // A refusal (limits, archived chat) is plain words the model can tell people about.
          if (err instanceof FollowUpRefused) return { error: err.message };
          return { error: "The follow-up could not be scheduled." };
        }
      },
    }),
  };

  return {
    tools,
    describeCall() {
      return { label: "Scheduling a follow-up" } as StepInfo;
    },
    describeResult(_name, _input, output) {
      const out = (output ?? {}) as { step?: StepInfo; error?: string };
      if (out.step) return out.step;
      if (out.error) return { label: "Could not schedule a follow-up" };
      return { label: "Scheduled a follow-up" };
    },
  };
}

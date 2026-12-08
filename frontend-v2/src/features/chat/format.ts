import type { Message } from "@texera-v2/protocol";

/** Consecutive messages from the same author within this window render as one visual group. */
export const COMPACT_WINDOW_MS = 5 * 60 * 1000;

const pad = (n: number) => String(n).padStart(2, "0");

/** Local wall-clock time as HH:mm. */
export function formatTime(iso: string): string {
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** "Today", "Yesterday", or a short date (with the year when it is not the current one). */
export function dayLabel(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  const days = Math.round((startOfDay(now) - startOfDay(d)) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

export interface GroupedMessage {
  message: Message;
  /** Renders as a continuation row: no avatar/name header. */
  compact: boolean;
  /** Set on the first message of each local day; the label for the separator above it. */
  dayBreak?: string;
}

function authorKey(m: Message): string | null {
  switch (m.author.kind) {
    case "user":
      return `user:${m.author.uid}`;
    case "agent":
      return `agent:${m.author.handle}`;
    case "system":
      return null;
  }
}

/** System messages, comment threads and agent replies (which carry a step log) keep their own header. */
function canCompact(m: Message): boolean {
  return m.author.kind !== "system" && m.anchor === null && m.author.kind !== "agent";
}

export function groupMessages(messages: Message[]): GroupedMessage[] {
  const out: GroupedMessage[] = [];
  let prev: Message | undefined;
  for (const message of messages) {
    const newDay =
      prev === undefined || new Date(prev.createdAt).toDateString() !== new Date(message.createdAt).toDateString();
    const gap = prev === undefined ? Infinity : Date.parse(message.createdAt) - Date.parse(prev.createdAt);
    const compact =
      !newDay &&
      prev !== undefined &&
      canCompact(prev) &&
      canCompact(message) &&
      authorKey(prev) === authorKey(message) &&
      gap <= COMPACT_WINDOW_MS;
    const item: GroupedMessage = { message, compact };
    if (newDay) item.dayBreak = dayLabel(message.createdAt);
    out.push(item);
    prev = message;
  }
  return out;
}

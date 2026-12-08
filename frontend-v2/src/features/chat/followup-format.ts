import { formatTime } from "./format";

/** Pending follow-up chips and the scheduled list re-render at this interval so "in N min" stays current. */
export const FOLLOW_UP_REFRESH_MS = 30_000;

/** Time until a due moment, phrased for a future event: "in 2 min", "in 3 h", "now". */
export function untilLabel(dueIso: string, now: number = Date.now()): string {
  const diff = Date.parse(dueIso) - now;
  if (diff <= 0) return "now";
  const minutes = Math.ceil(diff / 60_000);
  if (minutes < 1) return "in less than a minute";
  if (minutes < 60) return `in ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `in ${hours} h`;
  return `on ${new Date(dueIso).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
}

/** Local due time as HH:mm, with the date added when the follow-up is not due today. */
export function dueClock(dueIso: string, now: number = Date.now()): string {
  const d = new Date(dueIso);
  const today = new Date(now);
  const sameDay = d.toDateString() === today.toDateString();
  if (sameDay) return formatTime(dueIso);
  return `${d.toLocaleDateString("en-US", { month: "short", day: "numeric" })} ${formatTime(dueIso)}`;
}

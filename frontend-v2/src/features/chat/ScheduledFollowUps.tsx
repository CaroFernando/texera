import { useState, type KeyboardEvent } from "react";
import type { FollowUp } from "@texera-v2/protocol";
import { AlarmClock, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { dueClock, untilLabel } from "./followup-format";
import { useNow } from "./use-now";

export interface ScheduledFollowUpsProps {
  /** Pending follow-ups of the channel. Non-pending ones are ignored. */
  followUps: FollowUp[];
  /** Cancels one follow-up by id. */
  onCancel: (followUpId: string) => void;
  /** Jumps to the message that scheduled the follow-up. Omit to show notes as plain text. */
  onOpen?: (followUp: FollowUp) => void;
}

/** Channel header button "N scheduled" (hidden at 0) with a popover listing each pending follow-up. */
export function ScheduledFollowUps({ followUps, onCancel, onOpen }: ScheduledFollowUpsProps) {
  const [open, setOpen] = useState(false);
  const pending = followUps.filter(f => f.status === "pending");
  const now = useNow(open && pending.length > 0);

  if (pending.length === 0) return null;

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") setOpen(false);
  };

  return (
    <div className="relative" onKeyDown={onKeyDown}>
      <button
        type="button"
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen(o => !o)}
        className="flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-[12px] text-agent hover:bg-agent-soft"
      >
        <AlarmClock size={13} aria-hidden="true" />
        {`${pending.length} scheduled`}
        <ChevronDown size={12} aria-hidden="true" />
      </button>

      {open && (
        <div className="absolute top-full right-0 z-30 mt-1 w-80 rounded-lg border border-line bg-surface py-1 shadow-lg">
          <div className="px-3 py-1.5 text-[11.5px] font-semibold text-ink-3">Scheduled follow-ups</div>
          <ul aria-label="Scheduled follow-ups" className="max-h-80 overflow-y-auto">
            {pending.map(f => (
              <li key={f.id} className="flex flex-col gap-1 px-3 py-2 hover:bg-paper">
                <div className="flex items-start gap-2">
                  {onOpen ? (
                    <button
                      type="button"
                      onClick={() => {
                        onOpen(f);
                        setOpen(false);
                      }}
                      title="Show the message that scheduled this"
                      className="min-w-0 flex-1 cursor-pointer text-left text-[13px] text-ink hover:underline"
                    >
                      {f.note}
                    </button>
                  ) : (
                    <span className="min-w-0 flex-1 text-[13px] text-ink">{f.note}</span>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Cancel follow-up: ${f.note}`}
                    onClick={() => onCancel(f.id)}
                    className="h-6 shrink-0 px-1.5 text-[11.5px]"
                  >
                    Cancel
                  </Button>
                </div>
                <div className="text-[11.5px] text-ink-3">
                  {`${f.agent.name} ${untilLabel(f.dueAt, now)} (${dueClock(f.dueAt, now)})`}
                  {` · requested by ${f.requestedBy.name}`}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

import type { FollowUp } from "@texera-v2/protocol";
import { AlarmClock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { dueClock, untilLabel } from "./followup-format";
import { useNow } from "./use-now";

export interface FollowUpChipProps {
  followUp: FollowUp;
  /** Pending chips only: shows a Cancel button. Omit to hide it. */
  onCancel?: () => void;
  /** Disables Cancel while the cancel request is in flight. */
  cancelling?: boolean;
}

/** Under an agent reply: one scheduled follow-up (pending countdown, done, or cancelled/failed with its detail). */
export function FollowUpChip({ followUp, onCancel, cancelling = false }: FollowUpChipProps) {
  const pending = followUp.status === "pending";
  const now = useNow(pending);
  const agent = followUp.agent.name;
  const clock = dueClock(followUp.dueAt, now);

  let text: string;
  if (followUp.status === "pending") {
    text = `${agent} will check back ${untilLabel(followUp.dueAt, now)} (${clock})`;
  } else if (followUp.status === "done") {
    text = `Checked back ${clock}`;
  } else {
    text = followUp.status === "cancelled" ? "Follow-up cancelled" : "Follow-up failed";
  }

  return (
    <div
      data-followup-id={followUp.id}
      data-status={followUp.status}
      title={followUp.note}
      className="mt-1.5 flex max-w-full flex-wrap items-center gap-1.5 rounded-md border border-line bg-paper/60 px-2 py-1 text-[12px] text-ink-2"
    >
      <AlarmClock size={13} aria-hidden="true" className={pending ? "shrink-0 text-agent" : "shrink-0 text-ink-3"} />
      <span className={pending ? "min-w-0" : "min-w-0 text-ink-3"}>{text}</span>
      {!pending && followUp.detail && (
        <span className="min-w-0 text-[11.5px] text-ink-3">{`(${followUp.detail})`}</span>
      )}
      {pending && onCancel && (
        <Button
          size="sm"
          variant="ghost"
          disabled={cancelling}
          aria-label={`Cancel follow-up: ${followUp.note}`}
          onClick={onCancel}
          className="ml-auto h-6 px-1.5 text-[11.5px]"
        >
          Cancel
        </Button>
      )}
    </div>
  );
}

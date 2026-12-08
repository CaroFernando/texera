import { ArrowDown } from "lucide-react";

export interface NewMessagesPillProps {
  /** Shown only when the view is not at the bottom (pass `!following`). */
  visible: boolean;
  /** Messages that arrived since the reader left the bottom. */
  count: number;
  /** An agent reply is in progress; takes the label over the count. */
  replying: boolean;
  onJump: () => void;
}

/** Floating "N new messages" / "Texera is replying…" button over a scrolled-up list. Click jumps to the bottom. */
export function NewMessagesPill({ visible, count, replying, onJump }: NewMessagesPillProps) {
  if (!visible || (!replying && count === 0)) return null;
  const label = replying ? "Texera is replying…" : `${count} new ${count === 1 ? "message" : "messages"}`;
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center">
      <button
        type="button"
        onClick={onJump}
        className="pointer-events-auto flex cursor-pointer items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-[12px] font-medium text-ink shadow-md hover:border-line-strong"
      >
        <ArrowDown size={13} aria-hidden="true" className="text-agent" />
        <span role="status" aria-live="polite">
          {label}
        </span>
      </button>
    </div>
  );
}

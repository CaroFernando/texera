import { Lock } from "lucide-react";

/** Composer placeholder for a private chat (the caller passes it as `placeholder`). */
export const PRIVATE_COMPOSER_PLACEHOLDER = "Ask Texera anything about this workflow";

/** Empty state of a private chat, shown instead of the channel's "No messages yet" line. */
export function PrivateChatIntro() {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
      <span className="grid size-9 place-items-center rounded-full bg-agent-soft text-agent">
        <Lock size={16} aria-hidden="true" />
      </span>
      <p className="text-[14px] font-medium text-ink">Ask Texera anything about this workflow.</p>
      <p className="max-w-sm text-[12.5px] text-ink-3">
        Only you see this chat; changes it proposes appear on the shared canvas.
      </p>
    </div>
  );
}

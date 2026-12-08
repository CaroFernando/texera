import type { ReactNode } from "react";
import type { Message } from "@texera-v2/protocol";
import { Share2 } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { cn } from "@/components/ui/cn";
import { AgentText } from "./AgentText";
import { FOCUS_FLASH_CLASS } from "./focus-message";
import { formatTime } from "./format";
import type { OperatorHandlers } from "./Parts";

export interface SharedMessageProps extends OperatorHandlers {
  /** A system message with `shared` set (a reply shared from a private chat). */
  message: Message;
  flashing?: boolean;
  renderProposal?: (proposalId: string) => ReactNode;
  renderRun?: (runId: string) => ReactNode;
}

/**
 * A reply shared from someone's private chat to the channel: a header naming who shared it and the agent, then the
 * reply like an agent message, with its proposal and run cards.
 */
export function SharedMessage({
  message,
  flashing = false,
  operatorName,
  onHoverOperators,
  onSelectOperator,
  renderProposal,
  renderRun,
}: SharedMessageProps) {
  const shared = message.shared;
  const handlers: OperatorHandlers = { operatorName, onHoverOperators, onSelectOperator };
  const deleted = message.deletedAt !== null;

  return (
    <div
      data-message-id={message.id}
      className={cn("group flex gap-2.5 px-4 mt-2 py-1.5 hover:bg-paper/60", flashing && FOCUS_FLASH_CLASS)}
    >
      <Avatar name={shared?.byName ?? "Shared"} size={32} className="mt-0.5" />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="flex items-center gap-1.5 text-[12px] text-ink-2">
            <Share2 size={12} className="shrink-0 self-center text-agent" aria-hidden="true" />
            {shared
              ? `${shared.byName} shared from a private chat with ${shared.agentName}`
              : "Shared from a private chat"}
          </span>
          <time dateTime={message.createdAt} className="text-[11px] text-ink-3">
            {formatTime(message.createdAt)}
          </time>
        </div>

        {deleted ? (
          <p className="text-[13px] text-ink-3 italic">This message was deleted.</p>
        ) : (
          <div className="text-[13.5px] leading-relaxed text-ink">
            <AgentText parts={message.parts} {...handlers} />
            {message.agent?.runId && renderRun?.(message.agent.runId)}
            {message.agent?.proposalId && renderProposal?.(message.agent.proposalId)}
          </div>
        )}
      </div>
    </div>
  );
}

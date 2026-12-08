import { useRef, type ReactNode } from "react";
import type { Message, Part } from "@texera-v2/protocol";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DaySeparator } from "./MessageList";
import { useFocusFlash } from "./focus-message";
import { groupMessages } from "./format";
import { MessageItem } from "./MessageItem";
import { NewMessagesPill } from "./NewMessagesPill";
import { OperatorChip, type OperatorHandlers } from "./Parts";
import { usePrefersReducedMotion } from "./reduced-motion";
import { TypingIndicator } from "./TypingIndicator";
import { useArrivals } from "./use-arrivals";
import { useStickToBottom } from "./use-stick-to-bottom";
import { useUnseenMessages } from "./use-unseen";

export interface ThreadViewProps extends OperatorHandlers {
  root: Message;
  replies: Message[];
  meUid: number;
  /** Used in the header when the thread is not about an operator. */
  channelName: string;
  onReact: (messageId: string, emoji: string) => void;
  onEdit?: (messageId: string, parts: Part[]) => void;
  onDelete?: (messageId: string) => void;
  onStopAgent?: (turnId: string) => void;
  renderProposal?: (proposalId: string) => ReactNode;
  renderRun?: (runId: string) => ReactNode;
  /** Renders the chip for each follow-up id an agent reply scheduled (see MessageItem.renderFollowUp). */
  renderFollowUp?: (followUpId: string) => ReactNode;
  onBack: () => void;
  composer: ReactNode;
  typingNames: string[];
  /** Done agent replies: offers "Share to #channel" (see MessageItem.onShare). */
  onShare?: (messageId: string) => void;
  /** Channel name in the share label. Default "general". */
  shareTargetName?: string;
  /** Ids of replies already shared; they show "Shared". */
  sharedIds?: ReadonlySet<string>;
  /** Scroll to this message (centered) and highlight it; then onFocusDone is called. */
  focusMessageId?: string | null;
  onFocusDone?: () => void;
}

/** A Slack-style thread: the root message, its replies, a typing line and the composer. */
export function ThreadView({
  root,
  replies,
  meUid,
  channelName,
  operatorName,
  onHoverOperators,
  onSelectOperator,
  onReact,
  onEdit,
  onDelete,
  onStopAgent,
  renderProposal,
  renderRun,
  renderFollowUp,
  onBack,
  composer,
  typingNames,
  onShare,
  shareTargetName,
  sharedIds,
  focusMessageId = null,
  onFocusDone,
}: ThreadViewProps) {
  const handlers: OperatorHandlers = { operatorName, onHoverOperators, onSelectOperator };
  const items = groupMessages(replies);
  const count = replies.length;
  const listRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const flashId = useFocusFlash(listRef, focusMessageId, onFocusDone, replies);
  const { following, jumpToBottom } = useStickToBottom(listRef, contentRef, {
    disengageKey: focusMessageId,
    firstKey: root.id,
  });
  const unseen = useUnseenMessages(replies, following);
  const isArrival = useArrivals(replies);
  const reduced = usePrefersReducedMotion();

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface">
      <div className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-2.5">
        <Button variant="ghost" size="icon" aria-label="Back" onClick={onBack}>
          <ArrowLeft size={16} />
        </Button>
        <div className="min-w-0">
          <div className="text-[13.5px] font-semibold text-ink">Thread</div>
          <div className="truncate text-[11.5px] text-ink-3">
            {root.anchor ? (
              <>
                on <OperatorChip operatorId={root.anchor.operatorId} label={root.anchor.label} {...handlers} />
              </>
            ) : (
              `in #${channelName}`
            )}
          </div>
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col">
        <div ref={listRef} className="flex min-h-0 flex-1 flex-col overflow-y-auto py-2 [overflow-anchor:none]">
          <div ref={contentRef} className="flex flex-col">
            <MessageItem
              message={root}
              meUid={meUid}
              showAnchor={false}
              showThreadSummary={false}
              {...handlers}
              onReact={emoji => onReact(root.id, emoji)}
              onEdit={onEdit ? parts => onEdit(root.id, parts) : undefined}
              onDelete={onDelete ? () => onDelete(root.id) : undefined}
              onStopAgent={onStopAgent}
              renderProposal={renderProposal}
              renderRun={renderRun}
              renderFollowUp={renderFollowUp}
              onShare={onShare}
              shareTargetName={shareTargetName}
              shared={sharedIds?.has(root.id)}
              flashing={flashId === root.id}
            />
            <div className="flex items-center gap-3 px-4 py-2 text-[11px] font-medium text-ink-3" role="separator">
              <span className="h-px flex-1 bg-line" />
              <span>{`${count} ${count === 1 ? "reply" : "replies"}`}</span>
              <span className="h-px flex-1 bg-line" />
            </div>
            {items.map(({ message, compact, dayBreak }) => (
              <div key={message.id}>
                {dayBreak && <DaySeparator label={dayBreak} />}
                <MessageItem
                  message={message}
                  compact={compact}
                  meUid={meUid}
                  {...handlers}
                  onReact={emoji => onReact(message.id, emoji)}
                  onEdit={onEdit ? parts => onEdit(message.id, parts) : undefined}
                  onDelete={onDelete ? () => onDelete(message.id) : undefined}
                  onStopAgent={onStopAgent}
                  renderProposal={renderProposal}
                  renderRun={renderRun}
                  renderFollowUp={renderFollowUp}
                  onShare={onShare}
                  shareTargetName={shareTargetName}
                  shared={sharedIds?.has(message.id)}
                  flashing={flashId === message.id}
                  arriving={!reduced && isArrival(message.id)}
                />
              </div>
            ))}
          </div>
        </div>
        <NewMessagesPill visible={!following} count={unseen.count} replying={unseen.replying} onJump={jumpToBottom} />
      </div>

      <div className="shrink-0">
        <TypingIndicator names={typingNames} />
      </div>
      <div className="shrink-0 border-t border-line px-4 py-3">{composer}</div>
    </div>
  );
}

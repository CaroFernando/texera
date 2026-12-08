import { Fragment, useMemo, useRef, type ReactNode } from "react";
import type { Message, Part } from "@texera-v2/protocol";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useFocusFlash } from "./focus-message";
import { groupMessages } from "./format";
import { MessageItem } from "./MessageItem";
import { NewMessagesPill } from "./NewMessagesPill";
import type { OperatorHandlers } from "./Parts";
import { useArrivals } from "./use-arrivals";
import { useUnseenMessages } from "./use-unseen";
import { useStickToBottom } from "./use-stick-to-bottom";
import { usePrefersReducedMotion } from "./reduced-motion";

export interface MessageListProps extends OperatorHandlers {
  messages: Message[];
  meUid: number;
  onReact: (messageId: string, emoji: string) => void;
  onOpenThread?: (messageId: string) => void;
  onEdit?: (messageId: string, parts: Part[]) => void;
  onDelete?: (messageId: string) => void;
  onStopAgent?: (turnId: string) => void;
  renderProposal?: (proposalId: string) => ReactNode;
  renderRun?: (runId: string) => ReactNode;
  /** Renders the chip for each follow-up id an agent reply scheduled (see MessageItem.renderFollowUp). */
  renderFollowUp?: (followUpId: string) => ReactNode;
  onLoadOlder?: () => void;
  hasOlder?: boolean;
  loadingOlder?: boolean;
  /** Done agent replies: offers "Share to #channel" (see MessageItem.onShare). */
  onShare?: (messageId: string) => void;
  /** Channel name in the share label. Default "general". */
  shareTargetName?: string;
  /** Ids of replies already shared; they show "Shared". */
  sharedIds?: ReadonlySet<string>;
  /** Scroll to this message (centered) and highlight it; then onFocusDone is called. */
  focusMessageId?: string | null;
  onFocusDone?: () => void;
  /** Shown instead of the default line when the list has no messages (e.g. the private chat intro). */
  emptyState?: ReactNode;
}

export function DaySeparator({ label }: { label: string }) {
  return (
    <div role="separator" className="flex items-center gap-3 px-4 py-2 text-[11px] font-medium text-ink-3">
      <span className="h-px flex-1 bg-line" />
      <span>{label}</span>
      <span className="h-px flex-1 bg-line" />
    </div>
  );
}

/**
 * Scrolling message list with day separators, compact grouping and "load older". It stays pinned to the bottom while
 * content grows, until the reader scrolls up; a pill offers to jump back down (see useStickToBottom).
 */
export function MessageList({
  messages,
  meUid,
  operatorName,
  onHoverOperators,
  onSelectOperator,
  onReact,
  onOpenThread,
  onEdit,
  onDelete,
  onStopAgent,
  renderProposal,
  renderRun,
  renderFollowUp,
  onLoadOlder,
  hasOlder = false,
  loadingOlder = false,
  onShare,
  shareTargetName,
  sharedIds,
  focusMessageId = null,
  onFocusDone,
  emptyState,
}: MessageListProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const flashId = useFocusFlash(scrollRef, focusMessageId, onFocusDone, messages);
  const { following, jumpToBottom } = useStickToBottom(scrollRef, contentRef, {
    disengageKey: focusMessageId,
    firstKey: messages[0]?.id,
  });
  const unseen = useUnseenMessages(messages, following);
  const isArrival = useArrivals(messages);
  const reduced = usePrefersReducedMotion();
  const items = useMemo(() => groupMessages(messages), [messages]);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        aria-label="Messages"
        className="flex min-h-0 flex-1 flex-col overflow-y-auto py-2 [overflow-anchor:none]"
      >
        {hasOlder && (
          <div className="flex justify-center pb-2">
            <Button variant="ghost" size="sm" onClick={() => onLoadOlder?.()} disabled={loadingOlder}>
              {loadingOlder ? (
                <>
                  <Spinner size={12} label="Loading older messages" />
                  Loading…
                </>
              ) : (
                "Load older messages"
              )}
            </Button>
          </div>
        )}
        <div ref={contentRef} className="flex flex-col">
          {messages.length === 0 &&
            (emptyState ?? (
              <p className="px-4 py-10 text-center text-[13px] text-ink-3">No messages yet. Say hello to the team.</p>
            ))}
          {items.map(({ message, compact, dayBreak }) => (
            <Fragment key={message.id}>
              {dayBreak && <DaySeparator label={dayBreak} />}
              <MessageItem
                message={message}
                compact={compact}
                meUid={meUid}
                operatorName={operatorName}
                onHoverOperators={onHoverOperators}
                onSelectOperator={onSelectOperator}
                onReact={emoji => onReact(message.id, emoji)}
                onOpenThread={onOpenThread ? () => onOpenThread(message.id) : undefined}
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
            </Fragment>
          ))}
        </div>
      </div>
      <NewMessagesPill visible={!following} count={unseen.count} replying={unseen.replying} onJump={jumpToBottom} />
    </div>
  );
}

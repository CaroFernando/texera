import { Fragment, useLayoutEffect, useMemo, useRef, type ReactNode, type UIEvent } from "react";
import type { Message, Part } from "@texera-v2/protocol";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useFocusFlash } from "./focus-message";
import { groupMessages } from "./format";
import { MessageItem } from "./MessageItem";
import type { OperatorHandlers } from "./Parts";

/** Pixels from the bottom within which the list still counts as "at the bottom". */
const NEAR_BOTTOM_PX = 64;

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

/** Scrolling message list with day separators, compact grouping and "load older". Scrolls to the bottom on new messages only when the user is already there. */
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
  const flashId = useFocusFlash(scrollRef, focusMessageId, onFocusDone, messages);
  const nearBottom = useRef(true);
  const lastMessageId = messages[messages.length - 1]?.id;
  const lastSeenId = useRef<string | undefined>(undefined);
  const items = useMemo(() => groupMessages(messages), [messages]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || lastMessageId === lastSeenId.current) return;
    const isFirstRender = lastSeenId.current === undefined;
    if (isFirstRender || nearBottom.current) el.scrollTop = el.scrollHeight;
    lastSeenId.current = lastMessageId;
  }, [lastMessageId]);

  const onScroll = (e: UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
  };

  return (
    <div
      ref={scrollRef}
      onScroll={onScroll}
      aria-label="Messages"
      className="flex min-h-0 flex-1 flex-col overflow-y-auto py-2"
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
          />
        </Fragment>
      ))}
    </div>
  );
}

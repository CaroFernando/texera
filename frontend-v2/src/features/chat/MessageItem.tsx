import { Fragment, useState, type ReactNode } from "react";
import type { Message, Part } from "@texera-v2/protocol";
import { partsText } from "@texera-v2/protocol";
import { Check, MoreHorizontal, MessageSquare, Share2 } from "lucide-react";
import { isAgentActive } from "@texera-v2/protocol";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { FOCUS_FLASH_CLASS } from "./focus-message";
import { formatTime } from "./format";
import { AgentSteps } from "./AgentSteps";
import { AgentText } from "./AgentText";
import { agentErrorText } from "./agent-errors";
import { OperatorChip, Parts, type OperatorHandlers } from "./Parts";
import { SharedMessage } from "./SharedMessage";
import "./chat.css";

const QUICK_REACTIONS = ["👍", "💡", "👀"] as const;

export interface MessageItemProps extends OperatorHandlers {
  message: Message;
  /** Continuation row of the same author: no avatar or header. */
  compact?: boolean;
  meUid: number;
  onReact: (emoji: string) => void;
  onOpenThread?: () => void;
  onEdit?: (parts: Part[]) => void;
  onDelete?: () => void;
  /** Agent replies only: stops the running turn. */
  onStopAgent?: (turnId: string) => void;
  /** Agent replies that produced a proposal: renders its card below the text. */
  renderProposal?: (proposalId: string) => ReactNode;
  /** Agent replies that asked for or started a workflow run: renders its card below the text. */
  renderRun?: (runId: string) => ReactNode;
  /** Agent replies that scheduled follow-ups: renders one chip per id in `agent.followUpIds`, after the cards. */
  renderFollowUp?: (followUpId: string) => ReactNode;
  /** Show "commented on <operator>" for anchored comment threads. Default true. */
  showAnchor?: boolean;
  /** Show the "N replies" row for thread roots. Default true. */
  showThreadSummary?: boolean;
  /** Done agent replies: offers "Share to #channel". Called with the message id; the caller posts the copy. */
  onShare?: (messageId: string) => void;
  /** Channel name in the share label. Default "general". */
  shareTargetName?: string;
  /** Set once this reply has been shared: the share action shows "Shared" and is disabled. */
  shared?: boolean;
  /** Highlighted after a "scroll to" (see useFocusFlash). */
  flashing?: boolean;
  /** First appended after the list was shown: slides in once (see useArrivals). */
  arriving?: boolean;
}

export function MessageItem({
  message,
  compact = false,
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
  showAnchor = true,
  showThreadSummary = true,
  onShare,
  shareTargetName = "general",
  shared = false,
  flashing = false,
  arriving = false,
}: MessageItemProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const handlers: OperatorHandlers = { operatorName, onHoverOperators, onSelectOperator };

  if (message.shared) {
    return (
      <SharedMessage
        message={message}
        flashing={flashing}
        operatorName={operatorName}
        onHoverOperators={onHoverOperators}
        onSelectOperator={onSelectOperator}
        renderProposal={renderProposal}
        renderRun={renderRun}
      />
    );
  }

  if (message.author.kind === "system") {
    return (
      <div className="px-4 py-1 text-[12px] text-ink-3 italic" data-message-id={message.id}>
        {partsText(message.parts)}
      </div>
    );
  }

  const deleted = message.deletedAt !== null;
  // Optimistic messages carry a "temp:" id until the server confirms them.
  const pending = message.id.startsWith("temp:");
  const isAgent = message.author.kind === "agent";
  const agentMeta = isAgent && message.agent ? message.agent : null;
  const hasText = message.parts.some(p => p.type === "text" && p.text.length > 0);
  const name = message.author.name;
  const isOwn = message.author.kind === "user" && message.author.uid === meUid;
  const canEdit = isOwn && !deleted && onEdit !== undefined;
  const canDelete = isOwn && !deleted && onDelete !== undefined;
  const showMenu = canEdit || canDelete;
  const canShare = isAgent && !deleted && agentMeta?.status === "done" && onShare !== undefined;

  const startEdit = () => {
    setDraft(partsText(message.parts));
    setEditing(true);
    setMenuOpen(false);
  };
  const saveEdit = () => {
    const text = draft.trim();
    if (!text || !onEdit) return;
    onEdit([{ type: "text", text }]);
    setEditing(false);
  };

  const replyCount = message.replyCount;
  const timeLabel = formatTime(message.createdAt);

  return (
    <div
      data-message-id={message.id}
      className={cn(
        "group relative flex gap-2.5 px-4 hover:bg-paper/60",
        compact ? "py-0.5" : "mt-2 py-1.5",
        pending && "opacity-60",
        flashing && FOCUS_FLASH_CLASS,
        arriving && "tx-chat-arrive",
      )}
    >
      {compact ? (
        <span className="w-8 shrink-0 pt-1 text-right text-[10px] text-ink-3 opacity-0 group-hover:opacity-100">
          {timeLabel}
        </span>
      ) : (
        <Avatar name={name} kind={isAgent ? "agent" : "human"} size={32} className="mt-0.5" />
      )}

      <div className="min-w-0 flex-1">
        {!compact && (
          <div className="flex items-baseline gap-2">
            <span className="text-[13px] font-semibold text-ink">{name}</span>
            {isAgent && <span className="rounded bg-agent-soft px-1 text-[10px] font-medium text-agent">agent</span>}
            <time dateTime={message.createdAt} className="text-[11px] text-ink-3">
              {timeLabel}
            </time>
            {pending && <span className="text-[11px] text-ink-3 italic">Sending…</span>}
          </div>
        )}

        {agentMeta && !deleted && (
          <AgentSteps
            agent={agentMeta}
            onStop={onStopAgent && isAgentActive(agentMeta.status) ? () => onStopAgent(agentMeta.turnId) : undefined}
            {...handlers}
          />
        )}

        {showAnchor && message.anchor && (
          <div className="text-[12px] text-ink-3">
            commented on{" "}
            <OperatorChip operatorId={message.anchor.operatorId} label={message.anchor.label} {...handlers} />
          </div>
        )}
        {message.alsoToChannel && message.threadRootId && (
          <div className="text-[11.5px] text-ink-3">replied to a thread</div>
        )}

        {deleted ? (
          <p className="text-[13px] text-ink-3 italic">This message was deleted.</p>
        ) : editing ? (
          <div className="mt-1 flex flex-col gap-1.5">
            <textarea
              aria-label="Edit message"
              value={draft}
              rows={2}
              autoFocus
              onChange={e => setDraft(e.target.value)}
              onKeyDown={e => {
                if (e.key === "Escape") setEditing(false);
                else if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  saveEdit();
                }
              }}
              className="w-full resize-none rounded-md border border-line-strong bg-paper px-2.5 py-1.5 text-[13.5px] text-ink outline-none focus:border-agent"
            />
            <div className="flex gap-1.5">
              <Button size="sm" variant="primary" onClick={saveEdit} disabled={!draft.trim()}>
                Save
              </Button>
              <Button size="sm" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : agentMeta ? (
          <div className="text-[13.5px] leading-relaxed text-ink">
            <AgentText
              parts={message.parts}
              caret={
                agentMeta.status === "thinking" || agentMeta.status === "working" || agentMeta.status === "streaming"
              }
              reveal={agentMeta.status === "streaming"}
              {...handlers}
            />
            {agentMeta.status === "failed" && !hasText && (
              <p role="alert" className="text-[12.5px] text-err">
                {agentErrorText(agentMeta.error)}
              </p>
            )}
            {agentMeta.status === "cancelled" && <p className="text-[12.5px] text-ink-3 italic">Stopped.</p>}
            {agentMeta.runId && renderRun?.(agentMeta.runId)}
            {agentMeta.proposalId && renderProposal?.(agentMeta.proposalId)}
            {agentMeta.followUpIds?.map(id => (
              <Fragment key={id}>{renderFollowUp?.(id)}</Fragment>
            ))}
          </div>
        ) : (
          <div className="text-[13.5px] leading-relaxed text-ink">
            <Parts parts={message.parts} {...handlers} />
            {message.editedAt && <span className="ml-1 text-[11px] text-ink-3">(edited)</span>}
          </div>
        )}

        {!deleted && message.reactions.length > 0 && (
          <div className="mt-1 flex flex-wrap items-center gap-1">
            {message.reactions.map(r => {
              const mine = r.uids.includes(meUid);
              return (
                <button
                  key={r.emoji}
                  type="button"
                  aria-pressed={mine}
                  onClick={() => onReact(r.emoji)}
                  className={cn(
                    "flex cursor-pointer items-center gap-1 rounded-full border px-1.5 text-[12px] leading-5",
                    mine ? "border-agent/50 bg-agent-soft" : "border-line bg-surface hover:border-line-strong",
                  )}
                >
                  {`${r.emoji} ${r.uids.length}`}
                </button>
              );
            })}
          </div>
        )}

        {showThreadSummary && replyCount > 0 && (
          <button
            type="button"
            onClick={() => onOpenThread?.()}
            className="mt-1 flex max-w-full cursor-pointer items-center gap-2 rounded-md px-1 py-0.5 text-[12px] hover:bg-ink/[0.04]"
          >
            <span className="flex -space-x-1">
              {message.replyAuthors.slice(0, 3).map((a, i) => (
                <Avatar key={`${a.name}-${i}`} name={a.name} size={18} className="ring-2 ring-surface" />
              ))}
            </span>
            <span className="font-semibold text-agent">{`${replyCount} ${replyCount === 1 ? "reply" : "replies"}`}</span>
            {message.lastReplyAt && (
              <span className="text-ink-3">{`Last reply ${formatTime(message.lastReplyAt)}`}</span>
            )}
          </button>
        )}
      </div>

      {!deleted && !editing && !pending && (
        <div className="absolute -top-3 right-4 hidden items-center gap-0.5 rounded-lg border border-line bg-surface p-0.5 shadow-sm group-focus-within:flex group-hover:flex">
          {QUICK_REACTIONS.map(e => (
            <button
              key={e}
              type="button"
              aria-label={`React with ${e}`}
              onClick={() => onReact(e)}
              className="grid h-6 w-6 cursor-pointer place-items-center rounded text-[14px] hover:bg-paper"
            >
              {e}
            </button>
          ))}
          {canShare && (
            <button
              type="button"
              disabled={shared}
              onClick={() => onShare(message.id)}
              className="flex h-6 cursor-pointer items-center gap-1 rounded px-1.5 text-[12px] text-ink-2 hover:bg-paper hover:text-ink disabled:cursor-default disabled:opacity-70"
            >
              {shared ? <Check size={12} /> : <Share2 size={12} />}
              {shared ? "Shared" : `Share to #${shareTargetName}`}
            </button>
          )}
          {onOpenThread && (
            <button
              type="button"
              onClick={onOpenThread}
              className="flex h-6 cursor-pointer items-center gap-1 rounded px-1.5 text-[12px] text-ink-2 hover:bg-paper hover:text-ink"
            >
              <MessageSquare size={12} />
              Reply in thread
            </button>
          )}
          {showMenu && (
            <div className="relative">
              <button
                type="button"
                aria-label="More actions"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen(o => !o)}
                className="grid h-6 w-6 cursor-pointer place-items-center rounded text-ink-2 hover:bg-paper hover:text-ink"
              >
                <MoreHorizontal size={14} />
              </button>
              {menuOpen && (
                <div
                  role="menu"
                  className="absolute top-full right-0 z-20 mt-1 w-28 overflow-hidden rounded-md border border-line bg-surface py-1 shadow-lg"
                >
                  {canEdit && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={startEdit}
                      className="block w-full cursor-pointer px-2.5 py-1 text-left text-[12.5px] hover:bg-paper"
                    >
                      Edit
                    </button>
                  )}
                  {canDelete && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onDelete?.();
                      }}
                      className="block w-full cursor-pointer px-2.5 py-1 text-left text-[12.5px] text-err hover:bg-paper"
                    >
                      Delete
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * The workflow's group chat (Layout E): channel view with threads; threads open in place
 * (back arrow), including Figma-style comment threads started from the canvas.
 */
import type { Chat, Member, Part } from "@texera-v2/protocol";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Spinner } from "@/components/ui/spinner";
import {
  ChatImagesProvider,
  ChannelHeader,
  ChannelView,
  Composer,
  MessageList,
  PRIVATE_COMPOSER_PLACEHOLDER,
  PrivateChatIntro,
  FollowUpChip,
  ScheduledFollowUps,
  SuggestedPrompts,
  ThreadView,
  TypingIndicator,
} from "@/features/chat";
import {
  useChatImageResolver,
  useUploadAttachment,
  useCancelTurn,
  useChannel,
  useCreateChat,
  useDeleteMessage,
  useEditMessage,
  useMarkRead,
  useSendMessage,
  useShareMessage,
  useFollowUps,
  useFollowUp,
  useCancelFollowUp,
  pendingFollowUps,
  useThread,
  useToggleReaction,
} from "@/features/chat-data";

const AGENTS = [{ handle: "texera", name: "Texera" }];

/** A comment the user is starting from the canvas (C tool) that has no message yet. */
export interface DraftComment {
  operatorId: string;
  label: string;
}

export interface ChatPanelProps {
  wid: number;
  chats: Chat[];
  activeChatId: string;
  onSelectChat(id: string): void;
  meUid: number;
  members: Member[];
  onlineUids: number[];
  operators: { id: string; label: string }[];
  operatorName(id: string): string | undefined;
  selection: { id: string; label: string }[];
  onClearSelection(): void;
  onHoverOperators(ids: string[]): void;
  onSelectOperator(id: string): void;
  threadRootId: string | null;
  onOpenThread(rootId: string | null): void;
  draftComment: DraftComment | null;
  onDraftCommentDone(rootId: string | null): void;
  typing: Record<string, { uid: number; name: string; threadRootId: string | null }[]>;
  sendTyping(chatId: string, threadRootId: string | null): void;
  /** Proposal card under agent replies that produced one (M5). */
  renderProposal?: (proposalId: string) => ReactNode;
  /** Run card under agent replies that asked for or started a run. */
  renderRun?: (runId: string) => ReactNode;
  /** The sender's selected computing unit; sent with messages so agent runs use it. */
  cuid?: number | null;
  /** The caller's own private chats with the agent (archived included), newest activity first. */
  privateChats: Chat[];
  /** Start a new private chat with the agent. */
  onNewPrivate(): void;
  onRenameChat(chatId: string, title: string): void;
  onArchiveChat(chatId: string, archived: boolean): void;
  /** Where "Share to #…" posts from a private chat (the first group chat). */
  shareTarget: Chat | null;
  /** Scroll to and flash this message (a suggestion clicked on the canvas). */
  focusMessageId?: string | null;
  onFocusDone?(): void;
  /** Scroll to a message (a scheduled follow-up's reply picked in the header list). */
  onFocusMessage?(messageId: string): void;
}

/** The chip under an agent reply for one follow-up it scheduled (P3). */
function FollowUpSlot({ chatId, id }: { chatId: string; id: string }) {
  const followUp = useFollowUp(chatId, id);
  const cancel = useCancelFollowUp();
  if (!followUp) return null;
  return (
    <FollowUpChip
      followUp={followUp}
      onCancel={followUp.status === "pending" ? () => cancel.mutate(followUp.id) : undefined}
      cancelling={cancel.isPending}
    />
  );
}

export function ChatPanel(props: ChatPanelProps) {
  const { wid, chats, activeChatId, onSelectChat, meUid, members, onlineUids } = props;
  const createChat = useCreateChat(wid);
  const followUps = useFollowUps(activeChatId);
  const cancelFollowUp = useCancelFollowUp();
  const renderFollowUp = useCallback((id: string) => <FollowUpSlot chatId={activeChatId} id={id} />, [activeChatId]);
  const chat = chats.find(c => c.id === activeChatId);
  const header = (
    <ChannelHeader
      chats={chats}
      currentChatId={activeChatId}
      onSelectChat={onSelectChat}
      privateChats={props.privateChats}
      onNewPrivate={props.onNewPrivate}
      onRenameChat={props.onRenameChat}
      onArchiveChat={props.onArchiveChat}
      scheduled={
        <ScheduledFollowUps
          followUps={pendingFollowUps(followUps.data ?? [])}
          onCancel={id => cancelFollowUp.mutate(id)}
          onOpen={f => f.messageId && props.onFocusMessage?.(f.messageId)}
        />
      }
      onCreateChat={title =>
        createChat.mutate(title, {
          onSuccess: c => onSelectChat(c.id),
        })
      }
      memberCount={members.length}
      members={members}
      onlineUids={onlineUids}
    />
  );

  const resolveAttachment = useChatImageResolver();
  const resolveImage = useCallback(
    (id: string) => {
      const st = resolveAttachment(id);
      return {
        url: st.url,
        loading: st.loading,
        error: st.error ? st.error.message || "Image unavailable" : undefined,
      };
    },
    [resolveAttachment],
  );
  const pane = props.draftComment ? (
    <DraftCommentView {...props} chatTitle={chat?.title ?? "general"} />
  ) : props.threadRootId ? (
    <ThreadPane {...props} chatTitle={chat?.title ?? "general"} renderFollowUp={renderFollowUp} />
  ) : (
    <ChannelPane {...props} header={header} meUid={meUid} renderFollowUp={renderFollowUp} />
  );
  return <ChatImagesProvider resolve={resolveImage}>{pane}</ChatImagesProvider>;
}

/** Selection (channel composer only) and the selected computing unit, or nothing. */
function messageContext(props: ChatPanelProps, withSelection = true) {
  const selection = withSelection && props.selection.length ? props.selection.map(s => s.id) : undefined;
  const cuid = props.cuid ?? undefined;
  return selection || cuid ? { ...(selection ? { selection } : {}), ...(cuid ? { cuid } : {}) } : undefined;
}

/** Uploads a pasted/dropped image into the chat and returns what the composer needs for the image part. */
function useImageUpload(chatId: string) {
  const { mutateAsync } = useUploadAttachment(chatId);
  return async (file: File) => {
    const img = await mutateAsync(file);
    return { attachmentId: img.attachmentId, width: img.width ?? undefined, height: img.height ?? undefined };
  };
}

function typingNames(typing: ChatPanelProps["typing"], chatId: string, threadRootId: string | null): string[] {
  return (typing[chatId] ?? []).filter(t => t.threadRootId === threadRootId).map(t => t.name);
}

function useMessageActions() {
  const cancelTurn = useCancelTurn();
  const react = useToggleReaction();
  const edit = useEditMessage();
  const del = useDeleteMessage();
  const [error, setError] = useState<string | null>(null);
  const fail = (what: string) => (e: unknown) =>
    setError(`Couldn't ${what}${e instanceof Error && e.message ? `: ${e.message}` : "."}`);
  return {
    error,
    clearError: () => setError(null),
    actions: {
      onReact: (id: string, emoji: string) => react.mutate({ id, emoji }, { onError: fail("update the reaction") }),
      onEdit: (id: string, parts: Part[]) => edit.mutate({ id, parts }, { onError: fail("edit the message") }),
      onDelete: (id: string) => del.mutate(id, { onError: fail("delete the message") }),
      onStopAgent: (turnId: string) => cancelTurn.mutate(turnId, { onError: fail("stop Texera") }),
    },
  };
}

/** Dismissible error line for failed edits, deletes and reactions. */
function ActionError({ error, onClose }: { error: string | null; onClose(): void }) {
  if (!error) return null;
  return (
    <div
      role="alert"
      className="flex items-center gap-2 border-b border-err/30 bg-err/10 px-3 py-1.5 text-[12px] text-err"
    >
      <span className="flex-1">{error}</span>
      <button
        type="button"
        onClick={onClose}
        className="cursor-pointer text-err/80 hover:text-err"
        aria-label="Dismiss"
      >
        ×
      </button>
    </div>
  );
}

function ChannelPane(props: ChatPanelProps & { header: React.ReactNode; renderFollowUp: (id: string) => ReactNode }) {
  const { activeChatId, meUid } = props;
  const channel = useChannel(activeChatId);
  const send = useSendMessage(activeChatId);
  const upload = useImageUpload(activeChatId);
  const markRead = useMarkRead(activeChatId);
  const { actions, error, clearError } = useMessageActions();
  const mentionable = useMemo(() => props.members.filter(m => m.uid !== meUid), [props.members, meUid]);
  const isPrivate = props.chats.find(c => c.id === activeChatId)?.visibility === "private";
  // An archived chat is read-only until it is unarchived (the server refuses new messages with 409).
  const archived = props.chats.find(c => c.id === activeChatId)?.archived === true;
  const share = useShareMessage();
  const [sharedIds, setSharedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [shareError, setShareError] = useState<string | null>(null);
  const target = props.shareTarget;
  const onShare =
    isPrivate && target
      ? (messageId: string) => {
          setShareError(null);
          share.mutate(
            { messageId, targetChatId: target.id },
            {
              onSuccess: () => setSharedIds(prev => new Set([...prev, messageId])),
              onError: e => setShareError(`Couldn't share${e instanceof Error && e.message ? `: ${e.message}` : "."}`),
            },
          );
        }
      : undefined;

  // A focused message that is not a channel message (a thread reply): open its thread instead.
  const { focusMessageId, onOpenThread } = props;
  const loaded = !channel.isLoading;
  const inChannel = !!focusMessageId && channel.messages.some(m => m.id === focusMessageId);
  useEffect(() => {
    if (focusMessageId && loaded && !inChannel) onOpenThread(focusMessageId);
  }, [focusMessageId, loaded, inChannel, onOpenThread]);

  // Reading the channel clears its unread count.
  const lastId = channel.messages.at(-1)?.id;
  const { mutate: markReadMutate } = markRead;
  useEffect(() => {
    if (lastId && !lastId.startsWith("temp:")) markReadMutate(undefined);
  }, [lastId, markReadMutate]);

  return (
    <ChannelView
      header={
        <>
          {props.header}
          <ActionError error={error ?? shareError} onClose={() => (clearError(), setShareError(null))} />
        </>
      }
      list={
        channel.isLoading ? (
          <div className="grid h-full place-items-center">
            <Spinner label="Loading messages" />
          </div>
        ) : (
          <MessageList
            messages={channel.messages}
            meUid={meUid}
            operatorName={props.operatorName}
            onHoverOperators={props.onHoverOperators}
            onSelectOperator={props.onSelectOperator}
            onOpenThread={id => props.onOpenThread(id)}
            onLoadOlder={() => void channel.fetchOlder()}
            hasOlder={channel.hasOlder}
            renderProposal={props.renderProposal}
            renderRun={props.renderRun}
            renderFollowUp={props.renderFollowUp}
            onShare={onShare}
            shareTargetName={target?.title}
            sharedIds={sharedIds}
            focusMessageId={inChannel ? focusMessageId : null}
            onFocusDone={props.onFocusDone}
            emptyState={isPrivate ? <PrivateChatIntro /> : undefined}
            {...actions}
          />
        )
      }
      typing={<TypingIndicator names={typingNames(props.typing, activeChatId, null)} />}
      composer={
        <>
          {archived && (
            <div className="mx-3 mb-2 flex items-center gap-2 rounded-lg border border-line bg-paper px-3 py-2 text-[12px] text-ink-2">
              <span className="flex-1">This chat is archived. Unarchive it to continue.</span>
              <button
                type="button"
                className="cursor-pointer rounded-md px-2 py-1 font-medium text-agent hover:bg-agent/10"
                onClick={() => props.onArchiveChat(activeChatId, false)}
              >
                Unarchive
              </button>
            </div>
          )}
          <SuggestedPrompts
            selectionLabel={props.selection.length === 1 ? props.selection[0].label : undefined}
            disabled={send.isPending || archived}
            onAsk={text => {
              void send
                .mutateAsync({
                  // In a private chat every message goes to the agent: no mention needed.
                  parts: isPrivate
                    ? [{ type: "text", text }]
                    : [
                        { type: "mention", target: { kind: "agent", handle: AGENTS[0].handle, name: AGENTS[0].name } },
                        { type: "text", text: ` ${text}` },
                      ],
                  context: messageContext(props),
                })
                .catch(() => undefined);
            }}
          />
          <Composer
            disabled={archived}
            onUploadImage={upload}
            members={isPrivate ? [] : mentionable}
            agents={isPrivate ? [] : AGENTS}
            mentions={!isPrivate}
            operators={props.operators}
            selection={props.selection}
            onClearSelection={props.onClearSelection}
            placeholder={
              isPrivate ? PRIVATE_COMPOSER_PLACEHOLDER : "Message the team · @ to mention, # for an operator"
            }
            onTyping={() => props.sendTyping(activeChatId, null)}
            onSend={parts =>
              send.mutateAsync({
                parts,
                context: messageContext(props),
              })
            }
          />
        </>
      }
    />
  );
}

function ThreadPane(props: ChatPanelProps & { chatTitle: string; renderFollowUp: (id: string) => ReactNode }) {
  // May be a reply's id (a focused message): the server answers with its thread, replies go to the real root.
  const openedId = props.threadRootId!;
  const thread = useThread(openedId);
  const rootId = thread.data?.root.id ?? openedId;
  const isPrivate = props.chats.find(c => c.id === props.activeChatId)?.visibility === "private";
  const archived = props.chats.find(c => c.id === props.activeChatId)?.archived === true;
  const send = useSendMessage(props.activeChatId);
  const upload = useImageUpload(props.activeChatId);
  const { actions, error, clearError } = useMessageActions();
  const mentionable = useMemo(() => props.members.filter(m => m.uid !== props.meUid), [props.members, props.meUid]);

  if (thread.isLoading || !thread.data) {
    return (
      <div className="grid h-full place-items-center">
        <Spinner label="Loading thread" />
      </div>
    );
  }
  return (
    <div className="flex h-full flex-col">
      <ActionError error={error} onClose={clearError} />
      <div className="min-h-0 flex-1">
        <ThreadView
          root={thread.data.root}
          replies={thread.data.replies}
          meUid={props.meUid}
          channelName={props.chatTitle}
          operatorName={props.operatorName}
          onHoverOperators={props.onHoverOperators}
          onSelectOperator={props.onSelectOperator}
          onBack={() => props.onOpenThread(null)}
          typingNames={typingNames(props.typing, props.activeChatId, rootId)}
          renderProposal={props.renderProposal}
          renderRun={props.renderRun}
          renderFollowUp={props.renderFollowUp}
          focusMessageId={props.focusMessageId}
          onFocusDone={props.onFocusDone}
          {...actions}
          composer={
            <Composer
              disabled={archived}
              onUploadImage={upload}
              members={isPrivate ? [] : mentionable}
              agents={isPrivate ? [] : AGENTS}
              mentions={!isPrivate}
              operators={props.operators}
              placeholder={isPrivate ? "Reply to Texera…" : "Reply… @Texera to ask the agent"}
              autoFocus
              showAlsoToChannel
              channelName={props.chatTitle}
              onTyping={() => props.sendTyping(props.activeChatId, rootId)}
              onSend={(parts, { alsoToChannel }) =>
                send.mutateAsync({ parts, threadRootId: rootId, alsoToChannel, context: messageContext(props, false) })
              }
            />
          }
        />
      </div>
    </div>
  );
}

/** Starting a comment on an operator: the first message becomes an anchored thread root. */
function DraftCommentView(props: ChatPanelProps & { chatTitle: string }) {
  const draft = props.draftComment!;
  const send = useSendMessage(props.activeChatId);
  const upload = useImageUpload(props.activeChatId);
  const mentionable = useMemo(() => props.members.filter(m => m.uid !== props.meUid), [props.members, props.meUid]);
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        <button
          type="button"
          className="cursor-pointer rounded-md px-1.5 py-1 text-[13px] text-ink-2 hover:bg-ink/[0.06]"
          onClick={() => props.onDraftCommentDone(null)}
        >
          ← Back
        </button>
        <span className="text-[14px] font-semibold">New comment</span>
        <span className="truncate text-[12px] text-ink-3">
          on {props.operatorName(draft.operatorId) ?? draft.label}
        </span>
      </div>
      <div className="grid flex-1 place-items-center p-6 text-center text-[12.5px] text-ink-3">
        Start a conversation about this operator. Everyone on the workflow sees it in #{props.chatTitle} and on the
        canvas.
      </div>
      <div className="px-3 pb-3">
        <Composer
          onUploadImage={upload}
          members={mentionable}
          agents={AGENTS}
          operators={props.operators}
          placeholder="Add a comment… @ to mention"
          autoFocus
          onSend={async parts => {
            const m = await send.mutateAsync({
              parts,
              anchor: { operatorId: draft.operatorId, label: props.operatorName(draft.operatorId) ?? draft.label },
              context: messageContext(props, false),
            });
            props.onDraftCommentDone(m.id);
          }}
        />
      </div>
    </div>
  );
}

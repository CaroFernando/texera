import { useCallback, useMemo } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type Chat, type Member, type Message, type Part, isAgentActive } from "@texera-v2/protocol";
import {
  cancelTurn,
  createChat,
  deleteMessage,
  editMessage,
  getThread,
  listChannelMessages,
  listChats,
  listComments,
  listMembers,
  markChatRead,
  openPrivateChat,
  postMessage,
  shareMessage,
  toggleReaction,
  updateChat,
  type ChatPatch,
  type OpenPrivateChatOptions,
} from "@/lib/api/chat";
import { queryKeys } from "@/lib/query";
import { useSession } from "@/lib/session";
import {
  applyMessageCreated,
  applyMessageUpdated,
  applyServerCopy,
  findMessage,
  insertTempMessage,
  mapMessageEverywhere,
  markMessageDeleted,
  removeTempMessage,
  upsertChat,
  withReactionToggled,
} from "./cache";

export const CHANNEL_PAGE_SIZE = 50;

/** Chats of a workflow. The server creates "general" on first use. */
export function useChats(wid: number) {
  return useQuery({ queryKey: queryKeys.chats(wid), queryFn: () => listChats(wid) });
}

export function useCreateChat(wid: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (title: string) => createChat(wid, title),
    onSuccess: (chat: Chat) => upsertChat(queryClient, chat),
  });
}

/**
 * A private chat with the agent on `wid`: the caller's latest one (created on first use), or a brand-new one with
 * `{ new: true }`. Upserts it into the chat list.
 */
export function useOpenPrivateChat(wid: number) {
  const queryClient = useQueryClient();
  return useMutation<Chat, Error, OpenPrivateChatOptions | void>({
    mutationFn: opts => openPrivateChat(wid, opts ?? {}),
    onSuccess: chat => upsertChat(queryClient, chat),
  });
}

export interface UpdateChatInput {
  chatId: string;
  patch: ChatPatch;
}

/** Renames and/or archives a chat (owner of a private chat). Upserts the server copy into the chat list. */
export function useUpdateChat() {
  const queryClient = useQueryClient();
  return useMutation<Chat, Error, UpdateChatInput>({
    mutationFn: ({ chatId, patch }) => updateChat(chatId, patch),
    onSuccess: chat => upsertChat(queryClient, chat),
  });
}

export interface ShareInput {
  messageId: string;
  targetChatId: string;
}

/**
 * "Share to #channel". The returned system message goes into the target chat's channel cache at once; the socket
 * frame for the same message is then a no-op. The sharer's own action never counts as unread.
 */
export function useShareMessage() {
  const queryClient = useQueryClient();
  return useMutation<Message, Error, ShareInput>({
    mutationFn: ({ messageId, targetChatId }) => shareMessage(messageId, targetChatId),
    onSuccess: message => applyMessageCreated(queryClient, message, { activeChatId: message.chatId }),
  });
}

/** The caller's private chat among a workflow's chats, if it exists. */
export function privateChatOf(chats: readonly Chat[] | undefined, uid: number): Chat | undefined {
  return chats?.find(c => c.visibility === "private" && c.ownerUid === uid);
}

/** All private chats of `uid` on a workflow, archived ones included; newest activity first (last message, else created). */
export function privateChatsOf(chats: readonly Chat[] | undefined, uid: number): Chat[] {
  const activity = (c: Chat) => Date.parse(c.lastMessageAt ?? c.createdAt);
  return (chats ?? [])
    .filter(c => c.visibility === "private" && c.ownerUid === uid)
    .sort((a, b) => activity(b) - activity(a));
}

/** The group chats of a workflow (everything that is not a private chat). */
export function groupChats(chats: readonly Chat[] | undefined): Chat[] {
  return (chats ?? []).filter(c => c.visibility === "group");
}

export function useMembers(wid: number) {
  return useQuery({ queryKey: queryKeys.members(wid), queryFn: (): Promise<Member[]> => listMembers(wid) });
}

/** Anchored comment roots of a chat. */
export function useComments(chatId: string | null) {
  return useQuery({
    queryKey: queryKeys.comments(chatId ?? ""),
    queryFn: () => listComments(chatId as string),
    enabled: chatId !== null,
  });
}

function dedupeById(messages: Message[]): Message[] {
  const seen = new Set<string>();
  const out: Message[] = [];
  for (const m of messages) {
    if (seen.has(m.id)) continue;
    seen.add(m.id);
    out.push(m);
  }
  return out;
}

/**
 * Channel view of a chat. The first page is the newest 50 messages; `fetchOlder` loads the
 * page before the oldest loaded message. `messages` is oldest to newest.
 */
export function useChannel(chatId: string | null) {
  const query = useInfiniteQuery({
    queryKey: queryKeys.channel(chatId ?? ""),
    queryFn: ({ pageParam }) => listChannelMessages(chatId as string, { before: pageParam, limit: CHANNEL_PAGE_SIZE }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: () => undefined,
    // The first (oldest) loaded page decides what to fetch next: the page before its oldest message.
    getPreviousPageParam: firstPage => (firstPage.length >= CHANNEL_PAGE_SIZE ? firstPage[0]?.id : undefined),
    enabled: chatId !== null,
  });

  const { hasPreviousPage, isFetchingPreviousPage, fetchPreviousPage } = query;
  const messages = useMemo(() => dedupeById(query.data?.pages.flat() ?? []), [query.data]);

  const fetchOlder = useCallback(async () => {
    if (!hasPreviousPage || isFetchingPreviousPage) return;
    await fetchPreviousPage();
  }, [hasPreviousPage, isFetchingPreviousPage, fetchPreviousPage]);

  return {
    messages,
    fetchOlder,
    hasOlder: hasPreviousPage ?? false,
    isLoading: query.isLoading,
    error: query.error ?? null,
  };
}

/** A thread: its root and every reply. Disabled while `rootId` is null. */
export function useThread(rootId: string | null) {
  return useQuery({
    queryKey: queryKeys.thread(rootId ?? ""),
    queryFn: () => getThread(rootId as string),
    enabled: rootId !== null,
  });
}

export interface SendInput {
  parts: Part[];
  threadRootId?: string | null;
  anchor?: { operatorId: string; label: string } | null;
  alsoToChannel?: boolean;
  context?: { selection?: string[] } | null;
}

type SendVariables = SendInput & { clientMessageId: string };

function buildTempMessage(chatId: string, vars: SendVariables): Message {
  const user = useSession.getState().user;
  return {
    id: `temp:${vars.clientMessageId}`,
    chatId,
    author: { kind: "user", uid: user?.uid ?? 0, name: user?.name ?? "" },
    parts: vars.parts,
    threadRootId: vars.threadRootId ?? null,
    anchor: vars.anchor ?? null,
    alsoToChannel: vars.alsoToChannel ?? false,
    replyCount: 0,
    lastReplyAt: null,
    replyAuthors: [],
    reactions: [],
    context: vars.context ?? null,
    clientMessageId: vars.clientMessageId,
    createdAt: new Date().toISOString(),
    editedAt: null,
    deletedAt: null,
  };
}

/**
 * Posts to a chat. `mutate` / `mutateAsync` take the message body and generate the
 * clientMessageId. The message appears at once as a temporary copy, which the server copy replaces
 * on success and which is removed on error (the error is rethrown).
 */
export function useSendMessage(chatId: string) {
  const queryClient = useQueryClient();
  const mutation = useMutation<Message, Error, SendVariables>({
    mutationFn: vars =>
      postMessage(chatId, {
        clientMessageId: vars.clientMessageId,
        parts: vars.parts,
        threadRootId: vars.threadRootId ?? null,
        anchor: vars.anchor ?? null,
        alsoToChannel: vars.alsoToChannel ?? false,
        context: vars.context ?? null,
      }),
    onMutate: vars => {
      insertTempMessage(queryClient, buildTempMessage(chatId, vars));
    },
    // Replaces the temporary copy only. Reply stats are not bumped here: the frame path bumps them
    // once, and a copy that arrived first over the socket is already in place.
    onSuccess: message => applyServerCopy(queryClient, message),
    onError: (_error, vars) => removeTempMessage(queryClient, vars.clientMessageId),
  });

  const withClientId = useCallback(
    (input: SendInput): SendVariables => ({ ...input, clientMessageId: crypto.randomUUID() }),
    [],
  );
  const { mutate, mutateAsync } = mutation;
  const send = useCallback(
    (input: SendInput, options?: Parameters<typeof mutate>[1]) => mutate(withClientId(input), options),
    [mutate, withClientId],
  );
  const sendAsync = useCallback((input: SendInput) => mutateAsync(withClientId(input)), [mutateAsync, withClientId]);

  return { ...mutation, mutate: send, mutateAsync: sendAsync };
}

export function useEditMessage() {
  const queryClient = useQueryClient();
  return useMutation<Message, Error, { id: string; parts: Part[] }>({
    mutationFn: ({ id, parts }) => editMessage(id, parts),
    onSuccess: message => applyMessageUpdated(queryClient, message),
  });
}

export function useDeleteMessage() {
  const queryClient = useQueryClient();
  return useMutation<void, Error, string>({
    mutationFn: id => deleteMessage(id),
    onSuccess: (_data, id) => markMessageDeleted(queryClient, id),
  });
}

/**
 * Toggles the signed-in user's reaction. Shows the change at once. On error only the toggled
 * message is restored to its pre-toggle copy, so other live updates in the caches survive.
 */
export function useToggleReaction() {
  const queryClient = useQueryClient();
  return useMutation<Message, Error, { id: string; emoji: string }, { previous: Message | undefined }>({
    mutationFn: ({ id, emoji }) => toggleReaction(id, emoji),
    onMutate: async ({ id, emoji }) => {
      await Promise.all([
        queryClient.cancelQueries({ queryKey: queryKeys.channels }),
        queryClient.cancelQueries({ queryKey: queryKeys.threads }),
        queryClient.cancelQueries({ queryKey: queryKeys.commentLists }),
      ]);
      const previous = findMessage(queryClient, id);
      const uid = useSession.getState().user?.uid ?? 0;
      mapMessageEverywhere(queryClient, id, m => withReactionToggled(m, emoji, uid));
      return { previous };
    },
    onSuccess: message => applyMessageUpdated(queryClient, message),
    onError: (_error, vars, context) => {
      const previous = context?.previous;
      if (previous) mapMessageEverywhere(queryClient, vars.id, () => previous);
    },
  });
}

/** Marks the chat read up to `at` (default: now) and clears its local unread count. */
export function useMarkRead(chatId: string) {
  const queryClient = useQueryClient();
  return useMutation<void, Error, string | undefined>({
    mutationFn: at => markChatRead(chatId, at),
    onSuccess: () => {
      queryClient.setQueriesData<Chat[]>({ queryKey: queryKeys.chatLists }, list =>
        list?.map(c => (c.id === chatId ? { ...c, unreadCount: 0 } : c)),
      );
    },
  });
}

/** Stops a running agent turn. Rejects with 404 (unknown turn) or 409 (already finished). */
export function useCancelTurn() {
  return useMutation<void, Error, string>({ mutationFn: turnId => cancelTurn(turnId) });
}

/** Messages written by an agent whose turn is still running, oldest first. */
export function activeAgentMessages(messages: Message[]): Message[] {
  return messages.filter(m => m.agent != null && isAgentActive(m.agent.status));
}

/** The newest running agent message in the channel, for a "Texera is thinking…" indicator. */
export function useActiveAgentTurn(chatId: string | null): Message | null {
  const { messages } = useChannel(chatId);
  return useMemo(() => activeAgentMessages(messages).at(-1) ?? null, [messages]);
}

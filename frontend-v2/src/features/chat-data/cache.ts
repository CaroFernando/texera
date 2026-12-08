import type { InfiniteData, QueryClient, QueryKey } from "@tanstack/react-query";
import { type Chat, type Message, type ServerFrame, isAgentActive } from "@texera-v2/protocol";
import type { ThreadResponse } from "@/lib/api/chat";
import { queryKeys } from "@/lib/query";
import { useSession } from "@/lib/session";
import { applyFollowUpFrame } from "./followups-cache";

/** Channel cache: pages of 50, `pages[0]` is the oldest loaded page; each page is oldest to newest. */
export type ChannelData = InfiniteData<Message[], string | undefined>;

export const TEMP_PREFIX = "temp:";

export interface FrameOptions {
  /** Chat the user is looking at; messages there are not counted as unread. */
  activeChatId?: string | null;
  /** Defaults to the signed-in user. Messages by this uid never count as unread. */
  currentUid?: number | null;
}

/** Which caches a message belongs to. */
export interface MessageRoutes {
  channel: boolean;
  thread: string | null;
  comments: boolean;
}

export function routesOf(m: Pick<Message, "threadRootId" | "alsoToChannel" | "anchor">): MessageRoutes {
  return {
    channel: m.threadRootId === null || m.alsoToChannel,
    thread: m.threadRootId,
    comments: m.anchor !== null,
  };
}

function isTempOf(m: Message, clientMessageId: string): boolean {
  return m.id.startsWith(TEMP_PREFIX) && m.clientMessageId === clientMessageId;
}

/** Appends `m` unless its id is already present; drops the optimistic copy with the same clientMessageId. */
function insertInList(list: Message[], m: Message): Message[] {
  const kept = m.clientMessageId ? list.filter(x => !isTempOf(x, m.clientMessageId as string)) : list;
  if (kept.some(x => x.id === m.id)) return kept;
  return [...kept, m];
}

function channelHas(data: ChannelData, id: string): boolean {
  return data.pages.some(page => page.some(x => x.id === id));
}

function insertChannel(data: ChannelData, m: Message): ChannelData {
  const pages = data.pages.map(page =>
    m.clientMessageId ? page.filter(x => !isTempOf(x, m.clientMessageId as string)) : page,
  );
  if (pages.some(page => page.some(x => x.id === m.id))) return { ...data, pages };
  if (pages.length === 0) return data;
  const last = pages.length - 1;
  pages[last] = [...pages[last]!, m];
  return { ...data, pages };
}

function mapChannel(data: ChannelData, fn: (m: Message) => Message): ChannelData {
  return { ...data, pages: data.pages.map(page => page.map(fn)) };
}

function mapThread(data: ThreadResponse, fn: (m: Message) => Message): ThreadResponse {
  return { root: fn(data.root), replies: data.replies.map(fn) };
}

function bumpReplyStats(m: Message, rootId: string, createdAt: string): Message {
  if (m.id !== rootId) return m;
  return { ...m, replyCount: m.replyCount + 1, lastReplyAt: createdAt };
}

function isLoaded(qc: QueryClient, key: QueryKey): boolean {
  return qc.getQueryData(key) !== undefined;
}

function channelHasSafe(qc: QueryClient, key: QueryKey, id: string): boolean {
  const data = qc.getQueryData<ChannelData>(key);
  return data !== undefined && channelHas(data, id);
}

function threadHasSafe(qc: QueryClient, key: QueryKey, id: string): boolean {
  const data = qc.getQueryData<ThreadResponse>(key);
  return data !== undefined && (data.root.id === id || data.replies.some(x => x.id === id));
}

function commentsHasSafe(qc: QueryClient, key: QueryKey, id: string): boolean {
  const data = qc.getQueryData<Message[]>(key);
  return data !== undefined && data.some(x => x.id === id);
}

/**
 * Puts the server copy of a message into every loaded cache it belongs to, replacing the temporary
 * copy with the same clientMessageId. Does not touch reply stats or unread counts.
 */
export function applyServerCopy(qc: QueryClient, m: Message): void {
  const routes = routesOf(m);
  const channelKey = queryKeys.channel(m.chatId);
  const commentsKey = queryKeys.comments(m.chatId);
  if (routes.channel) {
    qc.setQueryData<ChannelData>(channelKey, d => (d ? insertChannel(d, m) : d));
  }
  if (routes.comments) {
    qc.setQueryData<Message[]>(commentsKey, l => (l ? insertInList(l, m) : l));
  }
  if (routes.thread !== null) {
    qc.setQueryData<ThreadResponse>(queryKeys.thread(routes.thread), d =>
      d ? { ...d, replies: insertInList(d.replies, m) } : d,
    );
  }
}

/**
 * Applies a message.created frame. A message the caches already hold is ignored, so reply stats on
 * the root are bumped once per reply, whichever of the frame or the POST response arrives first.
 * Unread counts go up for channel messages from someone else in a chat that is not active.
 */
export function applyMessageCreated(qc: QueryClient, m: Message, opts: FrameOptions = {}): void {
  const routes = routesOf(m);
  const channelKey = queryKeys.channel(m.chatId);
  const commentsKey = queryKeys.comments(m.chatId);
  const threadKey = m.threadRootId !== null ? queryKeys.thread(m.threadRootId) : null;

  // "New" means no loaded cache this message belongs to already holds it.
  const known =
    (routes.channel && isLoaded(qc, channelKey) && channelHasSafe(qc, channelKey, m.id)) ||
    (threadKey !== null && isLoaded(qc, threadKey) && threadHasSafe(qc, threadKey, m.id)) ||
    (routes.comments && isLoaded(qc, commentsKey) && commentsHasSafe(qc, commentsKey, m.id));
  const isNew = !known;

  applyServerCopy(qc, m);

  if (isNew && m.threadRootId !== null) {
    const rootId = m.threadRootId;
    qc.setQueriesData<ChannelData>({ queryKey: queryKeys.channels }, d =>
      d ? mapChannel(d, x => bumpReplyStats(x, rootId, m.createdAt)) : d,
    );
    qc.setQueriesData<Message[]>({ queryKey: queryKeys.commentLists }, l =>
      l ? l.map(x => bumpReplyStats(x, rootId, m.createdAt)) : l,
    );
    qc.setQueriesData<ThreadResponse>({ queryKey: queryKeys.threads }, d =>
      d ? { ...d, root: bumpReplyStats(d.root, rootId, m.createdAt) } : d,
    );
  }

  if (routes.channel) {
    const currentUid = opts.currentUid !== undefined ? opts.currentUid : (useSession.getState().user?.uid ?? null);
    const fromOthers = !(m.author.kind === "user" && m.author.uid === currentUid);
    const activeChatId = opts.activeChatId ?? null;
    const unread = fromOthers && activeChatId !== m.chatId;
    qc.setQueriesData<Chat[]>({ queryKey: queryKeys.chatLists }, list =>
      list?.map(c =>
        c.id !== m.chatId
          ? c
          : {
              ...c,
              lastMessageAt: m.createdAt,
              unreadCount: unread ? c.unreadCount + 1 : c.unreadCount,
            },
      ),
    );
  }
}

/** Replaces the message with `id` wherever it is cached. Never inserts. */
export function mapMessageEverywhere(qc: QueryClient, id: string, fn: (m: Message) => Message): void {
  const replace = (m: Message) => (m.id === id ? fn(m) : m);
  qc.setQueriesData<ChannelData>({ queryKey: queryKeys.channels }, d => (d ? mapChannel(d, replace) : d));
  qc.setQueriesData<Message[]>({ queryKey: queryKeys.commentLists }, l => (l ? l.map(replace) : l));
  qc.setQueriesData<ThreadResponse>({ queryKey: queryKeys.threads }, d => (d ? mapThread(d, replace) : d));
}

/** The cached copy of a message, from any loaded channel, thread or comment list. */
export function findMessage(qc: QueryClient, id: string): Message | undefined {
  for (const [, data] of qc.getQueriesData<ChannelData>({ queryKey: queryKeys.channels })) {
    const hit = data?.pages.flat().find(m => m.id === id);
    if (hit) return hit;
  }
  for (const [, data] of qc.getQueriesData<ThreadResponse>({ queryKey: queryKeys.threads })) {
    if (data?.root.id === id) return data.root;
    const reply = data?.replies.find(m => m.id === id);
    if (reply) return reply;
  }
  for (const [, list] of qc.getQueriesData<Message[]>({ queryKey: queryKeys.commentLists })) {
    const hit = list?.find(m => m.id === id);
    if (hit) return hit;
  }
  return undefined;
}

/** message.updated: the server's copy replaces every cached copy. */
export function applyMessageUpdated(qc: QueryClient, m: Message): void {
  mapMessageEverywhere(qc, m.id, cached => mergeUpdate(cached, m));
}

/** A deleted message stays in place as a tombstone, as the server lists it after a refetch. */
export function tombstone(m: Message): Message {
  return { ...m, parts: [], deletedAt: m.deletedAt ?? new Date().toISOString() };
}

/** message.deleted: every cached copy becomes a tombstone. Replies of a deleted root stay visible. */
export function markMessageDeleted(qc: QueryClient, messageId: string): void {
  mapMessageEverywhere(qc, messageId, tombstone);
}

/** Optimistic copy of a message the user is posting. Routed like the server copy will be. */
export function insertTempMessage(qc: QueryClient, temp: Message): void {
  const routes = routesOf(temp);
  if (routes.channel) {
    qc.setQueryData<ChannelData>(queryKeys.channel(temp.chatId), d => (d ? insertChannel(d, temp) : d));
  }
  if (routes.comments) {
    qc.setQueryData<Message[]>(queryKeys.comments(temp.chatId), l => (l ? insertInList(l, temp) : l));
  }
  if (routes.thread !== null) {
    qc.setQueryData<ThreadResponse>(queryKeys.thread(routes.thread), d =>
      d ? { ...d, replies: insertInList(d.replies, temp) } : d,
    );
  }
}

/** Drops the optimistic copy with this clientMessageId from every cache. */
export function removeTempMessage(qc: QueryClient, clientMessageId: string): void {
  const keep = (m: Message) => !isTempOf(m, clientMessageId);
  qc.setQueriesData<ChannelData>({ queryKey: queryKeys.channels }, d =>
    d ? { ...d, pages: d.pages.map(page => page.filter(keep)) } : d,
  );
  qc.setQueriesData<Message[]>({ queryKey: queryKeys.commentLists }, l => (l ? l.filter(keep) : l));
  qc.setQueriesData<ThreadResponse>({ queryKey: queryKeys.threads }, d =>
    d ? { root: d.root, replies: d.replies.filter(keep) } : d,
  );
}

/** Adds or refreshes a chat in the workflow's chat list. Keeps the local unread count. */
export function upsertChat(qc: QueryClient, chat: Omit<Chat, "unreadCount">): void {
  qc.setQueriesData<Chat[]>({ queryKey: queryKeys.chats(chat.wid) }, list => {
    if (!list) return list;
    const existing = list.find(c => c.id === chat.id);
    if (!existing) return [...list, { ...chat, unreadCount: 0 }];
    return list.map(c => (c.id === chat.id ? { ...c, ...chat } : c));
  });
}

/** Toggles `uid`'s reaction with `emoji` on a message (pure). */
export function withReactionToggled(m: Message, emoji: string, uid: number): Message {
  const existing = m.reactions.find(r => r.emoji === emoji);
  if (existing?.uids.includes(uid)) {
    const reactions = m.reactions
      .map(r => (r.emoji === emoji ? { ...r, uids: r.uids.filter(u => u !== uid) } : r))
      .filter(r => r.uids.length > 0);
    return { ...m, reactions };
  }
  if (existing) {
    return { ...m, reactions: m.reactions.map(r => (r.emoji === emoji ? { ...r, uids: [...r.uids, uid] } : r)) };
  }
  return { ...m, reactions: [...m.reactions, { emoji, uids: [uid] }] };
}

/** Applies one server frame to the caches. Typing, subscription, pong and error frames are not cached. */
export function applyFrame(qc: QueryClient, frame: ServerFrame, opts: FrameOptions = {}): void {
  switch (frame.type) {
    case "message.created":
      applyMessageCreated(qc, frame.message, opts);
      return;
    case "message.updated":
      applyMessageUpdated(qc, frame.message);
      return;
    case "message.deleted":
      markMessageDeleted(qc, frame.messageId);
      return;
    case "message.delta":
      applyMessageDelta(qc, frame.messageId, frame.textDelta);
      return;
    case "chat.created":
    case "chat.updated":
      upsertChat(qc, frame.chat);
      return;
    case "followup.created":
    case "followup.updated":
      applyFollowUpFrame(qc, frame);
      return;
    default:
      return;
  }
}

/** Appends streamed text to the last text part of `m`, adding a text part when there is none. */
export function appendText(m: Message, textDelta: string): Message {
  const parts = [...m.parts];
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i];
    if (part?.type === "text") {
      parts[i] = { type: "text", text: part.text + textDelta };
      return { ...m, parts };
    }
  }
  parts.push({ type: "text", text: textDelta });
  return { ...m, parts };
}

/** A delta can still change a message that is streaming and not deleted. Anything else is final. */
function acceptsDeltas(m: Message): boolean {
  if (m.deletedAt !== null) return false;
  return m.agent == null || isAgentActive(m.agent.status);
}

/**
 * message.delta: streamed agent text in every cached copy of the message. Deltas for unknown,
 * finished or deleted messages are ignored; the next message.created or message.updated carries the text.
 */
export function applyMessageDelta(qc: QueryClient, messageId: string, textDelta: string): void {
  mapMessageEverywhere(qc, messageId, m => (acceptsDeltas(m) ? appendText(m, textDelta) : m));
}

function textLength(m: Message): number {
  return m.parts.reduce((n, p) => n + (p.type === "text" ? p.text.length : 0), 0);
}

/**
 * The server's copy replaces the cached one, except for a streaming agent message whose update
 * carries less text than we already streamed (e.g. parts [] mid-turn): keep the streamed text and
 * take everything else from the update. Final statuses always replace the message whole.
 */
export function mergeUpdate(cached: Message, incoming: Message): Message {
  const streaming = incoming.agent != null && isAgentActive(incoming.agent.status);
  if (streaming && textLength(incoming) < textLength(cached)) {
    return { ...incoming, parts: cached.parts };
  }
  return incoming;
}

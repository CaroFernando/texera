import {
  ChatSchema,
  MemberSchema,
  MessageSchema,
  type Chat,
  type Member,
  type Message,
  type Part,
  type PostMessageRequest,
} from "@texera-v2/protocol";
import { z } from "zod";
import { apiFetch } from "./client";

const ChatsSchema = z.array(ChatSchema);
const MessagesSchema = z.array(MessageSchema);
const MembersSchema = z.array(MemberSchema);
const ThreadSchema = z.object({ root: MessageSchema, replies: z.array(MessageSchema) });

export interface ThreadResponse {
  root: Message;
  replies: Message[];
}

export interface ChatPatch {
  title?: string;
  archived?: boolean;
}

export interface ChannelPageOptions {
  /** Only messages older than this message id. */
  before?: string;
  limit?: number;
}

function chatPath(chatId: string): string {
  return `/api/v2/chats/${encodeURIComponent(chatId)}`;
}

function messagePath(messageId: string): string {
  return `/api/v2/messages/${encodeURIComponent(messageId)}`;
}

/** Chats of a workflow. The server creates the "general" chat on first use. */
export function listChats(wid: number): Promise<Chat[]> {
  const params = new URLSearchParams({ wid: String(wid) });
  return apiFetch<Chat[]>(`/api/v2/chats?${params.toString()}`, { schema: ChatsSchema });
}

export function createChat(wid: number, title: string): Promise<Chat> {
  return apiFetch<Chat>("/api/v2/chats", { method: "POST", body: { wid, title }, schema: ChatSchema });
}

export function updateChat(chatId: string, patch: ChatPatch): Promise<Chat> {
  return apiFetch<Chat>(chatPath(chatId), { method: "PATCH", body: patch, schema: ChatSchema });
}

/** One page of channel messages, oldest to newest. Without `before` it returns the newest page. */
export function listChannelMessages(chatId: string, opts: ChannelPageOptions = {}): Promise<Message[]> {
  const params = new URLSearchParams();
  if (opts.before !== undefined) params.set("before", opts.before);
  if (opts.limit !== undefined) params.set("limit", String(opts.limit));
  const query = params.toString();
  const path = `${chatPath(chatId)}/messages${query ? `?${query}` : ""}`;
  return apiFetch<Message[]>(path, { schema: MessagesSchema });
}

/** Anchored comment roots of a chat, with reply stats. */
export function listComments(chatId: string): Promise<Message[]> {
  return apiFetch<Message[]>(`${chatPath(chatId)}/comments`, { schema: MessagesSchema });
}

/** Posts a message. The caller supplies `clientMessageId`; the server answers 200 when it was already posted. */
export function postMessage(chatId: string, request: PostMessageRequest): Promise<Message> {
  return apiFetch<Message>(`${chatPath(chatId)}/messages`, {
    method: "POST",
    body: request,
    schema: MessageSchema,
  });
}

export function markChatRead(chatId: string, at?: string): Promise<void> {
  return apiFetch<void>(`${chatPath(chatId)}/read`, { method: "POST", body: at === undefined ? {} : { at } });
}

export function getThread(rootId: string): Promise<ThreadResponse> {
  return apiFetch<ThreadResponse>(`${messagePath(rootId)}/thread`, { schema: ThreadSchema });
}

export function editMessage(messageId: string, parts: Part[]): Promise<Message> {
  return apiFetch<Message>(messagePath(messageId), { method: "PATCH", body: { parts }, schema: MessageSchema });
}

export function deleteMessage(messageId: string): Promise<void> {
  return apiFetch<void>(messagePath(messageId), { method: "DELETE" });
}

/** Toggles the caller's reaction; returns the message with its reactions. */
export function toggleReaction(messageId: string, emoji: string): Promise<Message> {
  return apiFetch<Message>(`${messagePath(messageId)}/reactions`, {
    method: "POST",
    body: { emoji },
    schema: MessageSchema,
  });
}

/** People who can open the workflow, for @mentions. */
export function listMembers(wid: number): Promise<Member[]> {
  return apiFetch<Member[]>(`/api/v2/workflows/${wid}/members`, { schema: MembersSchema });
}

/** Stops a running agent turn. 202 when stopped, 404 for an unknown turn, 409 when the turn already finished. */
export function cancelTurn(turnId: string): Promise<void> {
  return apiFetch<void>(`/api/v2/turns/${encodeURIComponent(turnId)}/cancel`, { method: "POST" });
}

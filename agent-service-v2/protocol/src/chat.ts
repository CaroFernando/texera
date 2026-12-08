/**
 * Group chat contracts (spec 03 + Layout E UX): one or more channels per workflow, Slack-style threads,
 * Figma-style comments anchored to operators, @mentions, #operator references, reactions.
 */
import { z } from "zod";

export const MAX_TEXT_LENGTH = 8000;
export const MAX_PARTS = 200;
/** Total characters across all text parts of one message. */
export const MAX_MESSAGE_LENGTH = 20000;
const shortText = z.string().max(200);

export const MentionTargetSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("user"), uid: z.number().int(), name: shortText }),
  z.object({ kind: z.literal("agent"), handle: z.string().max(64), name: shortText }),
]);
export type MentionTarget = z.infer<typeof MentionTargetSchema>;

/** Structured message body; the composer produces parts, the server never parses raw text for mentions. */
export const PartSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string().max(MAX_TEXT_LENGTH) }),
  z.object({ type: z.literal("mention"), target: MentionTargetSchema }),
  /** `label` is the operator's name when sent, so the message stays readable if it is renamed or deleted. */
  z.object({ type: z.literal("operatorRef"), operatorId: z.string().min(1).max(200), label: shortText }),
]);
export type Part = z.infer<typeof PartSchema>;

export const MessageAuthorSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("user"), uid: z.number().int(), name: z.string() }),
  z.object({ kind: z.literal("agent"), handle: z.string(), name: z.string() }),
  z.object({ kind: z.literal("system") }),
]);
export type MessageAuthor = z.infer<typeof MessageAuthorSchema>;

export const ReactionSchema = z.object({ emoji: z.string().min(1).max(16), uids: z.array(z.number().int()) });
export type Reaction = z.infer<typeof ReactionSchema>;

export const MessageSchema = z.object({
  id: z.string(),
  chatId: z.string(),
  author: MessageAuthorSchema,
  parts: z.array(PartSchema),
  /** Set on thread replies: the id of the thread's first message. */
  threadRootId: z.string().nullable(),
  /** Set on comment threads (Figma-style): the operator the thread is about. Only on roots. */
  anchor: z.object({ operatorId: z.string(), label: z.string() }).nullable(),
  /** A thread reply that was also posted to the channel ("Also send to #general"). */
  alsoToChannel: z.boolean(),
  /** Roots only: number of replies and time of the last one. */
  replyCount: z.number().int(),
  lastReplyAt: z.string().nullable(),
  replyAuthors: z.array(z.object({ uid: z.number().int().nullable(), name: z.string() })),
  reactions: z.array(ReactionSchema),
  context: z.object({ selection: z.array(z.string()).optional() }).nullable(),
  clientMessageId: z.string().nullable(),
  createdAt: z.string(),
  editedAt: z.string().nullable(),
  deletedAt: z.string().nullable(),
});
export type Message = z.infer<typeof MessageSchema>;

export const ChatSchema = z.object({
  id: z.string(),
  wid: z.number().int(),
  title: z.string(),
  archived: z.boolean(),
  createdAt: z.string(),
  lastMessageAt: z.string().nullable(),
  /** Top-level (channel) messages by others since the caller last read the chat. */
  unreadCount: z.number().int(),
});
export type Chat = z.infer<typeof ChatSchema>;

export const CHAT_TITLE = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[^\s#].*$/, "Titles cannot start with # or a space");

/** GET /api/v2/chats?wid= returns Chat[] (creates "general" on first use). POST /api/v2/chats */
export const CreateChatRequestSchema = z.object({ wid: z.number().int().positive(), title: CHAT_TITLE });
/** PATCH /api/v2/chats/:id */
export const UpdateChatRequestSchema = z.object({ title: CHAT_TITLE.optional(), archived: z.boolean().optional() });

/** POST /api/v2/chats/:id/messages */
export const PostMessageRequestSchema = z
  .object({
    clientMessageId: z.string().uuid(),
    parts: z.array(PartSchema).min(1).max(MAX_PARTS),
    threadRootId: z.string().uuid().nullable().optional(),
    anchor: z
      .object({ operatorId: z.string().min(1).max(200), label: shortText })
      .nullable()
      .optional(),
    alsoToChannel: z.boolean().optional(),
    context: z
      .object({ selection: z.array(z.string().max(200)).max(200).optional() })
      .nullable()
      .optional(),
  })
  .refine(m => !(m.threadRootId && m.anchor), { message: "Only thread roots can be anchored to an operator" })
  .refine(m => !(m.alsoToChannel && !m.threadRootId), { message: "alsoToChannel only applies to thread replies" })
  .refine(m => partsText(m.parts).length > 0 || m.parts.some(p => p.type !== "text"), {
    message: "A message needs some content",
  })
  .refine(m => textLength(m.parts) <= MAX_MESSAGE_LENGTH, {
    message: `Messages are limited to ${MAX_MESSAGE_LENGTH} characters`,
  });
export type PostMessageRequest = z.infer<typeof PostMessageRequestSchema>;

/** PATCH /api/v2/messages/:id */
export const EditMessageRequestSchema = z
  .object({ parts: z.array(PartSchema).min(1).max(MAX_PARTS) })
  .refine(m => textLength(m.parts) <= MAX_MESSAGE_LENGTH, {
    message: `Messages are limited to ${MAX_MESSAGE_LENGTH} characters`,
  });
/** POST /api/v2/messages/:id/reactions (toggles the caller's reaction) */
export const ToggleReactionRequestSchema = z.object({ emoji: z.string().min(1).max(16) });
/** POST /api/v2/chats/:id/read */
export const MarkReadRequestSchema = z.object({ at: z.string().datetime().optional() });

/** GET /api/v2/workflows/:wid/members — people who can open the workflow (for @mentions). */
export const MemberSchema = z.object({
  uid: z.number().int(),
  name: z.string(),
  email: z.string(),
  access: z.enum(["OWNER", "WRITE", "READ"]),
});
export type Member = z.infer<typeof MemberSchema>;

function textLength(parts: Part[]): number {
  return parts.reduce((n, p) => n + (p.type === "text" ? p.text.length : 0), 0);
}

/** Plain text of a message (mentions as @name, operator refs as #label). */
export function partsText(parts: Part[]): string {
  return parts
    .map(p => (p.type === "text" ? p.text : p.type === "mention" ? `@${p.target.name}` : `#${p.label}`))
    .join("")
    .trim();
}

/* ------------------------------------------------------------ event socket ------------------------------------------------------------ */

/** WebSocket path for chat events (same origin; the Vite proxy forwards /api/v2 to agent-service-v2). */
export const EVENTS_PATH = "/api/v2/events";

export const chatTopic = (chatId: string) => `chat:${chatId}`;
export const workflowTopic = (wid: number) => `workflow:${wid}`;

export const ClientFrameSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("subscribe"), topics: z.array(z.string()).min(1).max(50) }),
  z.object({ type: z.literal("unsubscribe"), topics: z.array(z.string()).min(1).max(50) }),
  z.object({ type: z.literal("typing"), chatId: z.string(), threadRootId: z.string().nullable().optional() }),
  z.object({ type: z.literal("ping") }),
]);
export type ClientFrame = z.infer<typeof ClientFrameSchema>;

export type ServerFrame =
  | { type: "subscribed"; topics: string[] }
  | { type: "message.created" | "message.updated"; topic: string; message: Message }
  | { type: "message.deleted"; topic: string; chatId: string; messageId: string }
  | { type: "chat.created" | "chat.updated"; topic: string; chat: Omit<Chat, "unreadCount"> }
  | { type: "typing"; topic: string; chatId: string; threadRootId: string | null; user: { uid: number; name: string } }
  | { type: "pong" }
  | { type: "error"; message: string };

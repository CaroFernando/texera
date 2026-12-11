/**
 * Group chat contracts (spec 03 + Layout E UX): one or more channels per workflow, Slack-style threads,
 * Figma-style comments anchored to operators, @mentions, #operator references, reactions.
 */
import { z } from "zod";
import type { WorkflowFrame } from "./proposals";
import type { RunFrame } from "./execution";
import type { FollowUpFrame } from "./followups";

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
  /** An uploaded image (pasted screenshot, or a chart the agent rendered). Bytes live in the attachment store. */
  z.object({
    type: z.literal("image"),
    attachmentId: z.string().uuid(),
    alt: shortText.optional(),
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
  }),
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

/** What an agent did during a turn, shown as a collapsible "Worked through N steps" (Claude-style). */
export const AgentStepSchema = z.object({
  id: z.string(),
  kind: z.enum(["tool", "note"]),
  /** Human-readable, e.g. "Read Filter's properties". */
  label: z.string(),
  toolName: z.string().optional(),
  /** Operators the step looked at (hover highlights them on the canvas). */
  operatorIds: z.array(z.string()).optional(),
  state: z.enum(["running", "done", "error"]),
});
export type AgentStep = z.infer<typeof AgentStepSchema>;

export const AgentTurnStatusSchema = z.enum([
  "queued",
  "thinking",
  "working",
  "streaming",
  "done",
  "failed",
  "cancelled",
]);
export type AgentTurnStatus = z.infer<typeof AgentTurnStatusSchema>;

/** Present on messages written by an agent. */
export const AgentMetaSchema = z.object({
  turnId: z.string(),
  status: AgentTurnStatusSchema,
  steps: z.array(AgentStepSchema),
  model: z.string().optional(),
  error: z.string().optional(),
  /** Set when the turn produced a proposal (M5): the reply shows its card. */
  proposalId: z.string().optional(),
  /** Set when the turn asked for or started a workflow run (M2/M6): the reply shows its run card. */
  runId: z.string().optional(),
  /** Follow-ups the turn scheduled (P3): the reply shows a chip per follow-up. */
  followUpIds: z.array(z.string()).optional(),
});
export type AgentMeta = z.infer<typeof AgentMetaSchema>;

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
  context: z.object({ selection: z.array(z.string()).optional(), cuid: z.number().int().optional() }).nullable(),
  clientMessageId: z.string().nullable(),
  createdAt: z.string(),
  editedAt: z.string().nullable(),
  deletedAt: z.string().nullable(),
  /** Agent replies only: turn status, steps, error. */
  agent: AgentMetaSchema.nullable().optional(),
  /**
   * System messages created by "Share to #channel" from a private chat (spec 11): who shared it. The parts are a copy
   * of the shared reply (images dropped); `agent` carries only the shared reply's proposalId / runId so the card shows.
   */
  shared: z.object({ byUid: z.number().int(), byName: z.string(), agentName: z.string() }).nullable().optional(),
});
export type Message = z.infer<typeof MessageSchema>;

/** Agent handles that can be mentioned; M4 ships the global @texera profile. */
export const isAgentActive = (status: AgentTurnStatus | undefined) =>
  status === "queued" || status === "thinking" || status === "working" || status === "streaming";

/** group: everyone with workflow access; private: one person + the agent (spec 11). */
export const ChatVisibilitySchema = z.enum(["group", "private"]);
export type ChatVisibility = z.infer<typeof ChatVisibilitySchema>;
/** Title of a new private chat until Texera names it after its first reply. */
export const PRIVATE_CHAT_TITLE = "New chat";
/** Longest title Texera gives a private chat. */
export const AUTO_TITLE_MAX = 60;

export const ChatSchema = z.object({
  id: z.string(),
  wid: z.number().int(),
  title: z.string(),
  visibility: ChatVisibilitySchema.default("group"),
  /** The one human member of a private chat; null for group chats. */
  ownerUid: z.number().int().nullable().default(null),
  /** Private chats only: still "New chat"; Texera names it after its first reply. Renaming by the owner clears it. */
  autoTitle: z.boolean().default(false),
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

/**
 * GET /api/v2/chats?wid= returns Chat[]: the group chats (creates "general" on first use) plus the caller's own private
 * chat when it exists, never anyone else's. POST /api/v2/chats creates a group chat.
 */
export const CreateChatRequestSchema = z.object({ wid: z.number().int().positive(), title: CHAT_TITLE });
/** POST /api/v2/chats/private → 200 Chat: the caller's private chat with the agent on `wid` (created on first use). */
export const OpenPrivateChatRequestSchema = z.object({
  wid: z.number().int().positive(),
  /** true: always start a new private chat. Default: the caller's most recently active non-archived one (created if none). */
  new: z.boolean().optional(),
});
/**
 * POST /api/v2/messages/:id/share → 201 Message (the system message in the target chat).
 * Only the owner of the private chat the message is in; only finished agent replies; the target must be a group chat
 * of the same workflow that is not archived. 400 otherwise, 404 when the caller can't see the message.
 */
export const ShareMessageRequestSchema = z.object({ targetChatId: z.string().uuid() });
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
      .object({
        selection: z.array(z.string().max(200)).max(200).optional(),
        /** The computing unit the sender has selected (agent runs use it). */
        cuid: z.number().int().positive().optional(),
      })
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
/** POST /api/v2/turns/:turnId/cancel (stops a running agent turn; 202, or 404/409). */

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
    .map(p =>
      p.type === "text"
        ? p.text
        : p.type === "mention"
          ? `@${p.target.name}`
          : p.type === "operatorRef"
            ? `#${p.label}`
            : `[image${p.alt ? `: ${p.alt}` : ""}]`,
    )
    .join("")
    .trim();
}

/* ------------------------------------------------------------ attachments ------------------------------------------------------------ */

/** Images people paste into the chat, and charts the agent renders. */
export const ATTACHMENT_MEDIA_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;

/**
 * POST /api/v2/chats/:id/attachments   raw body, Content-Type one of ATTACHMENT_MEDIA_TYPES, ?name= (optional)
 *   → 201 Attachment (413 too large, 415 wrong type, 403/404 like the chat)
 * GET  /api/v2/attachments/:id          → the bytes with their Content-Type (access = access to its chat)
 */
export const AttachmentSchema = z.object({
  id: z.string().uuid(),
  chatId: z.string(),
  mediaType: z.enum(ATTACHMENT_MEDIA_TYPES),
  size: z.number().int(),
  name: z.string().nullable(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  createdAt: z.string(),
});
export type Attachment = z.infer<typeof AttachmentSchema>;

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
  /** Streaming agent text: append `textDelta` to the message's text. */
  | { type: "message.delta"; topic: string; chatId: string; messageId: string; textDelta: string }
  | { type: "chat.created" | "chat.updated"; topic: string; chat: Omit<Chat, "unreadCount"> }
  | { type: "typing"; topic: string; chatId: string; threadRootId: string | null; user: { uid: number; name: string } }
  | { type: "pong" }
  | { type: "error"; message: string }
  /** Proposals, locks, annotations, settings (M5), on workflow:<wid>. */
  | WorkflowFrame
  | RunFrame
  | FollowUpFrame;

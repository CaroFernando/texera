import {
  AUTO_TITLE_MAX,
  chatTopic,
  workflowTopic,
  type AgentMeta,
  type Chat,
  type Message,
  type MessageAuthor,
  type PostMessageRequest,
  type Part,
  type ServerFrame,
  type SessionUser,
} from "@texera-v2/protocol";
import { AGENT_HANDLE, AGENT_NAME } from "../agent/profile";
import type { EventHub } from "../events/hub";
import { AccessError, type AccessChecker } from "./access";
import type { AttachmentRepo } from "../attachments/repo";
import {
  ChatConflict,
  type ChatRepo,
  type ChatRow,
  type MessageCursor,
  type MessageRow,
  type ReplyStats,
} from "./repo";

/** A request the service refuses; routes map `status` and `code` to the ErrorBody. */
export class ServiceError extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 409,
    readonly code: "bad_request" | "forbidden" | "not_found" | "conflict",
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "ServiceError";
  }
}

export type CancelOutcome = "cancelled" | "finished" | "unknown";

/** What the agent runtime plugs into the chat service. */
export interface AgentHooks {
  /**
   * A user message that mentions the agent was stored, or any user message in a private chat (spec 11). The call
   * must not block the request.
   */
  onMention(input: {
    chatId: string;
    wid: number;
    trigger: Message;
    invokedBy: { uid: number; name: string };
    token: string;
    /** Set when the chat is a private chat: its owner. The turn's proposals and drafts carry it as their origin. */
    privateOwner: { uid: number; name: string } | null;
  }): void;
  /** The workflow and chat a turn belongs to, or null for an unknown turn. */
  turnChat(turnId: string): Promise<{ wid: number; chatId: string } | null>;
  cancel(turnId: string, byUid: number): Promise<CancelOutcome>;
}

/** Writes from the agent runtime. Each write publishes the matching frame to the chat. */
export interface AgentChatPort {
  createReply(input: {
    chatId: string;
    threadRootId: string | null;
    parts: Part[];
    agentMeta: AgentMeta;
  }): Promise<Message>;
  updateReply(messageId: string, patch: { parts?: Part[]; agentMeta: AgentMeta }): Promise<Message>;
  /** Streamed text of an agent reply; clients append it to the message text. */
  publishDelta(chatId: string, messageId: string, textDelta: string): void;
  /**
   * The chat, for the runner: private chats still waiting for a title have autoTitle true. Null when unknown.
   */
  chatInfo(chatId: string): Promise<{ visibility: "group" | "private"; autoTitle: boolean; title: string } | null>;
  /**
   * Names a private chat after the agent's first reply. Only applies while autoTitle is still true (the owner may have
   * renamed it meanwhile); trims and caps the title at AUTO_TITLE_MAX; clears autoTitle; publishes chat.updated on
   * chat:<id>. Returns whether it applied.
   */
  applyAutoTitle(chatId: string, title: string): Promise<boolean>;
}

export interface ChatServiceDeps {
  repo: ChatRepo;
  access: AccessChecker;
  hub: EventHub;
  agent?: AgentHooks;
  /**
   * Attachment store: image parts must name an attachment of the same chat. When omitted (tests, demos) image parts
   * are not checked; wire it in production.
   */
  attachments?: Pick<AttachmentRepo, "get">;
  /** Tests only: skips the image check when no attachment store is wired. */
  allowUncheckedImages?: boolean;
  /** Called after a chat was archived (follow-ups cancel their pending ones). Must not throw. */
  onChatArchived?: (chatId: string) => void;
  now?: () => Date;
}

const isAgentMention = (part: Part) =>
  part.type === "mention" && part.target.kind === "agent" && part.target.handle.toLowerCase() === AGENT_HANDLE;

export interface PostResult {
  message: Message;
  created: boolean;
}

export interface ChatService {
  /** Throws AccessError unless the user may use the workflow. Used by routes that have a wid. */
  checkWorkflow(user: SessionUser, token: string, wid: number): Promise<void>;
  listChats(user: SessionUser, token: string, wid: number): Promise<Chat[]>;
  createChat(user: SessionUser, token: string, wid: number, title: string): Promise<Chat>;
  /**
   * Renames or archives a chat. Group chats need write access to the workflow. The owner of a private chat may rename
   * it (which clears autoTitle) and archive it, even on a read-only workflow.
   */
  updateChat(
    user: SessionUser,
    token: string,
    chatId: string,
    patch: { title?: string; archived?: boolean },
  ): Promise<Chat>;
  listMessages(
    user: SessionUser,
    token: string,
    chatId: string,
    opts: { before?: string; limit: number },
  ): Promise<Message[]>;
  listComments(user: SessionUser, token: string, chatId: string): Promise<Message[]>;
  /** Stops an agent turn. Throws 404 for unknown turns and 409 for finished ones. */
  cancelTurn(user: SessionUser, token: string, turnId: string): Promise<"cancelled">;
  /**
   * The caller's private chat with the agent on `wid` (spec 11). `new: true` always starts another one. By default the
   * most recently active non-archived private chat is returned, and one is created when there is none.
   */
  openPrivateChat(user: SessionUser, token: string, wid: number, opts?: { new?: boolean }): Promise<Chat>;
  /**
   * Shares a finished agent reply from the caller's private chat into a group chat of the same workflow, as a system
   * message (spec 11). Returns the new message.
   */
  share(user: SessionUser, token: string, messageId: string, targetChatId: string): Promise<Message>;
  /** Agent-side writes; see AgentChatPort. */
  agent: AgentChatPort;
  post(user: SessionUser, token: string, chatId: string, req: PostMessageRequest): Promise<PostResult>;
  thread(user: SessionUser, token: string, messageId: string): Promise<{ root: Message; replies: Message[] }>;
  edit(user: SessionUser, token: string, messageId: string, parts: Part[]): Promise<Message>;
  remove(user: SessionUser, token: string, messageId: string): Promise<void>;
  toggleReaction(user: SessionUser, token: string, messageId: string, emoji: string): Promise<Message>;
  markRead(user: SessionUser, token: string, chatId: string, at?: Date): Promise<void>;
  /** For the event socket: may this user receive events of `chat:<id>` or `workflow:<wid>`? */
  authorizeTopic(user: SessionUser, token: string, topic: string): Promise<boolean>;
  /**
   * The chat access rule for other modules (follow-ups): resolves with the chat when the user may use it, throws
   * AccessError / ServiceError 404 (also for someone else's private chat) otherwise.
   */
  chatFor(
    user: SessionUser,
    token: string,
    chatId: string,
  ): Promise<{ id: string; wid: number; archived: boolean; visibility: "group" | "private" }>;
}

const TITLE_QUOTES = /^["'`“”‘’«»]+|["'`“”‘’«»]+$/g;
const TITLE_TRAILING_PUNCTUATION = /[.!?;:,…\-–—]+$/;

/**
 * Turns the model's suggested title into a chat title: one line, no surrounding quotes, no trailing punctuation, at
 * most AUTO_TITLE_MAX characters (cut with an ellipsis). Empty when nothing usable is left.
 */
export function cleanAutoTitle(raw: string): string {
  let title = raw.replace(/\s+/g, " ").trim();
  let previous: string;
  do {
    previous = title;
    title = title.replace(TITLE_QUOTES, "").replace(TITLE_TRAILING_PUNCTUATION, "").trim();
  } while (title !== previous);
  const chars = Array.from(title);
  if (chars.length > AUTO_TITLE_MAX)
    title = `${chars
      .slice(0, AUTO_TITLE_MAX - 1)
      .join("")
      .trimEnd()}…`;
  return title;
}

export function authorDto(row: MessageRow): MessageAuthor {
  if (row.authorKind === "user") return { kind: "user", uid: row.authorUid ?? 0, name: row.authorName ?? "" };
  if (row.authorKind === "agent") return { kind: "agent", handle: row.authorHandle ?? "", name: row.authorName ?? "" };
  return { kind: "system" };
}

/** Message DTO per MessageSchema. Deleted messages keep their id and metadata but lose their parts. */
export function toMessageDto(
  row: MessageRow,
  stats: ReplyStats | undefined,
  reactions: Message["reactions"] | undefined,
): Message {
  return {
    id: row.id,
    chatId: row.chatId,
    author: authorDto(row),
    parts: row.deletedAt ? [] : row.parts,
    threadRootId: row.threadRootId,
    anchor: row.anchorOperatorId ? { operatorId: row.anchorOperatorId, label: row.anchorLabel ?? "" } : null,
    alsoToChannel: row.alsoToChannel,
    replyCount: stats?.count ?? 0,
    lastReplyAt: stats?.lastReplyAt?.toISOString() ?? null,
    replyAuthors: stats?.authors ?? [],
    reactions: reactions ?? [],
    context: row.context ?? null,
    agent: row.agentMeta ?? null,
    shared: row.shared ?? null,
    clientMessageId: row.clientMessageId,
    createdAt: row.createdAt.toISOString(),
    editedAt: row.editedAt?.toISOString() ?? null,
    deletedAt: row.deletedAt?.toISOString() ?? null,
  };
}

export function createChatService(deps: ChatServiceDeps): ChatService {
  const { repo, access, hub } = deps;
  const now = deps.now ?? (() => new Date());
  if (!deps.attachments && !deps.allowUncheckedImages) {
    throw new Error(
      "createChatService: attachments is required (image parts must belong to the chat); pass allowUncheckedImages only in tests",
    );
  }

  /** Every image part must be an attachment of this chat. */
  async function assertImagesInChat(chatId: string, parts: Part[]) {
    if (!deps.attachments) return;
    for (const part of parts) {
      if (part.type !== "image") continue;
      const row = await deps.attachments.get(part.attachmentId);
      if (!row || row.chatId !== chatId) throw new ServiceError(400, "bad_request", "image not found in this chat");
    }
  }

  const publish = (topic: string, frame: ServerFrame) => hub.publish(topic, frame);

  async function loadChat(chatId: string): Promise<ChatRow> {
    const chat = await repo.getChat(chatId);
    if (!chat) throw new ServiceError(404, "not_found", "Chat not found");
    return chat;
  }

  async function loadMessage(messageId: string): Promise<MessageRow> {
    const row = await repo.getMessage(messageId);
    if (!row) throw new ServiceError(404, "not_found", "Message not found");
    return row;
  }

  /** Message DTOs with reply stats for roots and reactions for every row. */
  async function hydrate(rows: MessageRow[]): Promise<Message[]> {
    if (rows.length === 0) return [];
    const roots = rows.filter(r => r.threadRootId === null).map(r => r.id);
    const [stats, reactions] = await Promise.all([repo.replyStats(roots), repo.reactions(rows.map(r => r.id))]);
    return rows.map(r => toMessageDto(r, stats.get(r.id), reactions.get(r.id)));
  }

  async function hydrateOne(row: MessageRow): Promise<Message> {
    return (await hydrate([row]))[0];
  }

  /** The chat as Chat (with the caller's unread count). */
  async function chatDto(row: ChatRow, uid: number): Promise<Chat> {
    const [unreadCount, last] = await Promise.all([repo.unreadCount(row.id, uid), repo.lastMessageAt(row.id)]);
    return { ...chatFrameDto(row, last), unreadCount };
  }

  function chatFrameDto(row: ChatRow, last: Date | null): Omit<Chat, "unreadCount"> {
    return {
      id: row.id,
      wid: row.wid,
      title: row.title,
      archived: row.archivedAt !== null,
      createdAt: row.createdAt.toISOString(),
      lastMessageAt: last?.toISOString() ?? null,
      visibility: row.visibility,
      ownerUid: row.ownerUid,
      autoTitle: row.autoTitle,
    };
  }

  async function publishChat(type: "chat.created" | "chat.updated", row: ChatRow) {
    const last = await repo.lastMessageAt(row.id);
    // Private chats are never announced on the workflow topic: only their owner may hear of them, on chat:<id>.
    const topic = row.visibility === "private" ? chatTopic(row.id) : workflowTopic(row.wid);
    publish(topic, { type, topic, chat: chatFrameDto(row, last) });
  }

  /** Sends the root's new reply stats to the channel after a reply is posted, edited or deleted. */
  async function publishRootUpdate(rootId: string) {
    const root = await repo.getMessage(rootId);
    if (!root) return;
    const dto = await hydrateOne(root);
    publish(chatTopic(root.chatId), { type: "message.updated", topic: chatTopic(root.chatId), message: dto });
  }

  /**
   * The one access rule for chats (spec 11). The caller must be able to use the chat's workflow; a private chat is
   * further limited to its owner. Anyone else gets 404, so a private chat's existence is not revealed.
   */
  async function loadChatFor(user: SessionUser, token: string, chatId: string) {
    const chat = await loadChat(chatId);
    const { readonly } = await access.check(user, token, chat.wid);
    assertCanUseChat(user, chat);
    return { chat, readonly };
  }

  /** The private-chat rule alone, for callers that already checked the workflow. */
  function assertCanUseChat(user: SessionUser, chat: ChatRow) {
    if (chat.visibility === "private" && chat.ownerUid !== user.uid) {
      throw new ServiceError(404, "not_found", "Chat not found");
    }
  }

  /** Loads the message and its chat, and applies the chat access rule. */
  async function loadMessageForUser(user: SessionUser, token: string, messageId: string) {
    const msg = await loadMessage(messageId);
    const { chat } = await loadChatFor(user, token, msg.chatId);
    return { msg, chat };
  }

  async function publishCreated(row: MessageRow): Promise<Message> {
    const message = await hydrateOne(row);
    publish(chatTopic(row.chatId), { type: "message.created", topic: chatTopic(row.chatId), message });
    if (row.threadRootId) await publishRootUpdate(row.threadRootId);
    return message;
  }

  const agentPort: AgentChatPort = {
    async createReply({ chatId, threadRootId, parts, agentMeta }) {
      const { message: row } = await repo.insertMessage({
        chatId,
        clientMessageId: null,
        authorKind: "agent",
        authorUid: null,
        authorName: AGENT_NAME,
        authorHandle: AGENT_HANDLE,
        parts,
        threadRootId,
        anchorOperatorId: null,
        anchorLabel: null,
        alsoToChannel: false,
        context: null,
        agentMeta,
        createdAt: now(),
      });
      return publishCreated(row);
    },

    async updateReply(messageId, patch) {
      const row = await repo.updateAgentMessage(messageId, patch);
      const message = await hydrateOne(row);
      publish(chatTopic(row.chatId), { type: "message.updated", topic: chatTopic(row.chatId), message });
      return message;
    },

    publishDelta(chatId, messageId, textDelta) {
      publish(chatTopic(chatId), { type: "message.delta", topic: chatTopic(chatId), chatId, messageId, textDelta });
    },

    async chatInfo(chatId) {
      const chat = await repo.getChat(chatId);
      return chat ? { visibility: chat.visibility, autoTitle: chat.autoTitle, title: chat.title } : null;
    },

    async applyAutoTitle(chatId, title) {
      const cleaned = cleanAutoTitle(title);
      if (cleaned === "") return false;
      const row = await repo.setAutoTitleIfPending(chatId, cleaned);
      if (!row) return false;
      await publishChat("chat.updated", row);
      return true;
    },
  };

  function assertAuthor(user: SessionUser, msg: MessageRow) {
    if (msg.authorKind !== "user" || msg.authorUid !== user.uid) {
      throw new ServiceError(403, "forbidden", "Only the author can change this message");
    }
  }

  return {
    agent: agentPort,

    async checkWorkflow(user, token, wid) {
      await access.check(user, token, wid);
    },

    async listChats(user, token, wid) {
      await access.check(user, token, wid);
      let rows = await repo.listChats(wid, user.uid);
      // "general" is created on first use when the workflow has no group chat; private chats do not count.
      if (!rows.some(row => row.visibility === "group")) {
        try {
          await repo.createChat(wid, "general", user.uid);
        } catch (err) {
          if (!(err instanceof ChatConflict)) throw err;
        }
        rows = await repo.listChats(wid, user.uid);
      }
      return Promise.all(rows.map(row => chatDto(row, user.uid)));
    },

    async openPrivateChat(user, token, wid, opts = {}) {
      await access.check(user, token, wid);
      const row = opts.new
        ? await repo.createPrivateChat(wid, user.uid)
        : await repo.openOrCreatePrivateChat(wid, user.uid);
      return chatDto(row, user.uid);
    },

    async createChat(user, token, wid, title) {
      await access.check(user, token, wid);
      let row: ChatRow;
      try {
        row = await repo.createChat(wid, title, user.uid);
      } catch (err) {
        if (err instanceof ChatConflict) throw new ServiceError(409, "conflict", err.message);
        throw err;
      }
      await publishChat("chat.created", row);
      return chatDto(row, user.uid);
    },

    async updateChat(user, token, chatId, patch) {
      const { chat, readonly } = await loadChatFor(user, token, chatId);
      // Renaming and archiving a group chat change it for everyone, so they need write access to the workflow.
      // A private chat only changes for its owner (loadChatFor already gave 404 to anyone else), so read-only is fine.
      if (chat.visibility === "group" && readonly) {
        throw new ServiceError(403, "forbidden", "Renaming or archiving a chat needs write access");
      }
      let row: ChatRow;
      try {
        row = await repo.updateChat(chatId, {
          title: patch.title,
          archivedAt: patch.archived === undefined ? undefined : patch.archived ? now() : null,
          // An owner's rename settles the title: Texera no longer replaces it after the first reply.
          autoTitle: patch.title === undefined ? undefined : false,
        });
      } catch (err) {
        if (err instanceof ChatConflict) throw new ServiceError(409, "conflict", err.message);
        throw err;
      }
      await publishChat("chat.updated", row);
      if (patch.archived === true) deps.onChatArchived?.(chatId);
      return chatDto(row, user.uid);
    },

    async chatFor(user, token, chatId) {
      const { chat } = await loadChatFor(user, token, chatId);
      return { id: chat.id, wid: chat.wid, archived: chat.archivedAt !== null, visibility: chat.visibility };
    },

    async listMessages(user, token, chatId, opts) {
      await loadChatFor(user, token, chatId);
      let before: MessageCursor | undefined;
      if (opts.before !== undefined) {
        const anchor = await repo.getMessage(opts.before);
        if (!anchor || anchor.chatId !== chatId) throw new ServiceError(404, "not_found", "Message not found in chat");
        before = { createdAt: anchor.createdAt, id: anchor.id };
      }
      return hydrate(await repo.listChannel(chatId, before, opts.limit));
    },

    async listComments(user, token, chatId) {
      await loadChatFor(user, token, chatId);
      return hydrate(await repo.listAnchoredRoots(chatId));
    },

    async post(user, token, chatId, req) {
      const { chat } = await loadChatFor(user, token, chatId);
      if (chat.visibility === "private" && req.anchor) {
        throw new ServiceError(400, "bad_request", "Private chats do not take comments on operators");
      }
      if (chat.archivedAt) throw new ServiceError(409, "conflict", "This chat is archived");
      await assertImagesInChat(chatId, req.parts);

      if (req.threadRootId) {
        const root = await repo.getMessage(req.threadRootId);
        if (!root || root.chatId !== chatId) throw new ServiceError(404, "not_found", "Thread root not found in chat");
        if (root.threadRootId !== null) {
          throw new ServiceError(400, "bad_request", "Replies can only be posted to a thread root");
        }
        if (root.deletedAt) throw new ServiceError(409, "conflict", "The thread root was deleted");
      }

      const { message: row, created } = await repo.insertMessage({
        chatId,
        clientMessageId: req.clientMessageId,
        authorKind: "user",
        authorUid: user.uid,
        authorName: user.name || user.email,
        authorHandle: null,
        parts: req.parts,
        threadRootId: req.threadRootId ?? null,
        anchorOperatorId: req.anchor?.operatorId ?? null,
        anchorLabel: req.anchor?.label ?? null,
        alsoToChannel: req.alsoToChannel ?? false,
        context: req.context ?? null,
        createdAt: now(),
      });
      const message = await hydrateOne(row);
      if (!created) return { message, created: false };

      publish(chatTopic(chatId), { type: "message.created", topic: chatTopic(chatId), message });
      if (row.threadRootId) await publishRootUpdate(row.threadRootId);
      // Every user message in a private chat starts a turn, mention or not (spec 11). Group chats need a mention.
      const privateOwner = chat.visibility === "private" ? { uid: user.uid, name: user.name || user.email } : null;
      if (deps.agent && (privateOwner !== null || req.parts.some(isAgentMention))) {
        deps.agent.onMention({
          chatId,
          wid: chat.wid,
          trigger: message,
          invokedBy: { uid: user.uid, name: user.name || user.email },
          token,
          privateOwner,
        });
      }
      return { message, created: true };
    },

    async cancelTurn(user, token, turnId) {
      // Intentional: any member with access to the workflow may stop a turn in a group chat. A turn of a private
      // chat is stopped by its owner only (404 for anyone else).
      const hooks = deps.agent;
      const located = hooks ? await hooks.turnChat(turnId) : null;
      if (!hooks || !located) throw new ServiceError(404, "not_found", "Turn not found");
      await loadChatFor(user, token, located.chatId);
      const outcome = await hooks.cancel(turnId, user.uid);
      if (outcome === "unknown") throw new ServiceError(404, "not_found", "Turn not found");
      if (outcome === "finished") throw new ServiceError(409, "conflict", "The turn already finished");
      return "cancelled";
    },

    async thread(user, token, messageId) {
      const { msg } = await loadMessageForUser(user, token, messageId);
      const rootId = msg.threadRootId ?? msg.id;
      const root = msg.threadRootId ? await loadMessage(rootId) : msg;
      const replies = await repo.listThread(rootId);
      const [rootDto] = await hydrate([root]);
      return { root: rootDto, replies: await hydrate(replies) };
    },

    async edit(user, token, messageId, parts) {
      const { msg } = await loadMessageForUser(user, token, messageId);
      assertAuthor(user, msg);
      if (msg.deletedAt) throw new ServiceError(409, "conflict", "The message was deleted");
      await assertImagesInChat(msg.chatId, parts);
      const row = await repo.editMessage(messageId, parts, now());
      const message = await hydrateOne(row);
      publish(chatTopic(row.chatId), { type: "message.updated", topic: chatTopic(row.chatId), message });
      return message;
    },

    async remove(user, token, messageId) {
      const { msg } = await loadMessageForUser(user, token, messageId);
      assertAuthor(user, msg);
      if (msg.deletedAt) throw new ServiceError(409, "conflict", "The message was already deleted");
      await repo.softDelete(messageId, now());
      publish(chatTopic(msg.chatId), {
        type: "message.deleted",
        topic: chatTopic(msg.chatId),
        chatId: msg.chatId,
        messageId,
      });
      if (msg.threadRootId) await publishRootUpdate(msg.threadRootId);
    },

    async toggleReaction(user, token, messageId, emoji) {
      const { msg } = await loadMessageForUser(user, token, messageId);
      if (msg.deletedAt) throw new ServiceError(409, "conflict", "The message was deleted");
      await repo.toggleReaction(messageId, user.uid, emoji);
      const message = await hydrateOne(await loadMessage(messageId));
      publish(chatTopic(msg.chatId), { type: "message.updated", topic: chatTopic(msg.chatId), message });
      return message;
    },

    async markRead(user, token, chatId, at) {
      await loadChatFor(user, token, chatId);
      await repo.markRead(chatId, user.uid, at ?? now());
    },

    async share(user, token, messageId, targetChatId) {
      const { msg, chat: source } = await loadMessageForUser(user, token, messageId);
      if (source.visibility !== "private") {
        throw new ServiceError(400, "bad_request", "Only replies from a private chat can be shared");
      }
      if (msg.deletedAt) throw new ServiceError(400, "bad_request", "The message was deleted");
      const meta = msg.agentMeta;
      if (msg.authorKind !== "agent" || meta === null) {
        throw new ServiceError(400, "bad_request", "Only agent replies can be shared");
      }
      if (meta.status !== "done") throw new ServiceError(400, "bad_request", "Only finished replies can be shared");

      const target = await loadChat(targetChatId);
      await access.check(user, token, target.wid);
      if (target.wid !== source.wid) {
        throw new ServiceError(400, "bad_request", "The target chat is in another workflow");
      }
      if (target.visibility !== "group") {
        throw new ServiceError(400, "bad_request", "Replies can only be shared into a group chat");
      }
      if (target.archivedAt) throw new ServiceError(400, "bad_request", "The target chat is archived");

      // Images stay in the private chat: the copy keeps the text and the card, and says what it was.
      const kept = msg.parts.filter(p => p.type !== "image");
      const parts: Part[] = kept.length > 0 ? kept : [{ type: "text", text: "(shared a chart)" }];
      // The card (proposal or run) is rebuilt from the shared reply's ids; the steps stay in the private chat.
      const agentMeta: AgentMeta | null =
        meta.proposalId || meta.runId
          ? {
              turnId: meta.turnId,
              status: "done",
              steps: [],
              ...(meta.proposalId ? { proposalId: meta.proposalId } : {}),
              ...(meta.runId ? { runId: meta.runId } : {}),
            }
          : null;
      const { message: row } = await repo.insertMessage({
        chatId: target.id,
        clientMessageId: null,
        authorKind: "system",
        authorUid: null,
        authorName: null,
        authorHandle: null,
        parts,
        threadRootId: null,
        anchorOperatorId: null,
        anchorLabel: null,
        alsoToChannel: false,
        context: null,
        agentMeta,
        shared: {
          byUid: user.uid,
          byName: user.name || user.email,
          agentName: msg.authorName ?? AGENT_NAME,
        },
        createdAt: now(),
      });
      return publishCreated(row);
    },

    async authorizeTopic(user, token, topic) {
      try {
        if (topic.startsWith("chat:")) {
          const chat = await repo.getChat(topic.slice("chat:".length));
          if (!chat) return false;
          await access.check(user, token, chat.wid);
          return chat.visibility !== "private" || chat.ownerUid === user.uid;
        }
        if (topic.startsWith("workflow:")) {
          const wid = Number(topic.slice("workflow:".length));
          if (!Number.isInteger(wid) || wid <= 0) return false;
          await access.check(user, token, wid);
          return true;
        }
        return false;
      } catch (err) {
        if (err instanceof AccessError) return false;
        throw err;
      }
    },
  };
}

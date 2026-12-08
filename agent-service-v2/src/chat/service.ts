import {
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
  /** A user message that mentions the agent was stored. The call must not block the request. */
  onMention(input: {
    chatId: string;
    wid: number;
    trigger: Message;
    invokedBy: { uid: number; name: string };
    token: string;
  }): void;
  /** The workflow a turn belongs to, or null for an unknown turn. */
  turnWid(turnId: string): Promise<number | null>;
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
    };
  }

  async function publishChat(type: "chat.created" | "chat.updated", row: ChatRow) {
    const last = await repo.lastMessageAt(row.id);
    publish(workflowTopic(row.wid), { type, topic: workflowTopic(row.wid), chat: chatFrameDto(row, last) });
  }

  /** Sends the root's new reply stats to the channel after a reply is posted, edited or deleted. */
  async function publishRootUpdate(rootId: string) {
    const root = await repo.getMessage(rootId);
    if (!root) return;
    const dto = await hydrateOne(root);
    publish(chatTopic(root.chatId), { type: "message.updated", topic: chatTopic(root.chatId), message: dto });
  }

  /** Loads the message, its chat, and checks the caller may use the chat's workflow. */
  async function loadMessageForUser(user: SessionUser, token: string, messageId: string) {
    const msg = await loadMessage(messageId);
    const chat = await loadChat(msg.chatId);
    await access.check(user, token, chat.wid);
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
      let rows = await repo.listChats(wid);
      if (rows.length === 0) {
        try {
          await repo.createChat(wid, "general", user.uid);
        } catch (err) {
          if (!(err instanceof ChatConflict)) throw err;
        }
        rows = await repo.listChats(wid);
      }
      return Promise.all(rows.map(row => chatDto(row, user.uid)));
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
      const chat = await loadChat(chatId);
      const { readonly } = await access.check(user, token, chat.wid);
      // Renaming and archiving change the chat for everyone, so they need write access to the workflow.
      if (readonly) throw new ServiceError(403, "forbidden", "Renaming or archiving a chat needs write access");
      let row: ChatRow;
      try {
        row = await repo.updateChat(chatId, {
          title: patch.title,
          archivedAt: patch.archived === undefined ? undefined : patch.archived ? now() : null,
        });
      } catch (err) {
        if (err instanceof ChatConflict) throw new ServiceError(409, "conflict", err.message);
        throw err;
      }
      await publishChat("chat.updated", row);
      return chatDto(row, user.uid);
    },

    async listMessages(user, token, chatId, opts) {
      const chat = await loadChat(chatId);
      await access.check(user, token, chat.wid);
      let before: MessageCursor | undefined;
      if (opts.before !== undefined) {
        const anchor = await repo.getMessage(opts.before);
        if (!anchor || anchor.chatId !== chatId) throw new ServiceError(404, "not_found", "Message not found in chat");
        before = { createdAt: anchor.createdAt, id: anchor.id };
      }
      return hydrate(await repo.listChannel(chatId, before, opts.limit));
    },

    async listComments(user, token, chatId) {
      const chat = await loadChat(chatId);
      await access.check(user, token, chat.wid);
      return hydrate(await repo.listAnchoredRoots(chatId));
    },

    async post(user, token, chatId, req) {
      const chat = await loadChat(chatId);
      await access.check(user, token, chat.wid);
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
      if (deps.agent && req.parts.some(isAgentMention)) {
        deps.agent.onMention({
          chatId,
          wid: chat.wid,
          trigger: message,
          invokedBy: { uid: user.uid, name: user.name || user.email },
          token,
        });
      }
      return { message, created: true };
    },

    async cancelTurn(user, token, turnId) {
      // Intentional: any member with access to the workflow may stop a turn. Chats are shared, so anyone who can
      // see the agent answering can also stop it, not only the person who mentioned the agent.
      const hooks = deps.agent;
      const wid = hooks ? await hooks.turnWid(turnId) : null;
      if (!hooks || wid === null) throw new ServiceError(404, "not_found", "Turn not found");
      await access.check(user, token, wid);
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
      const chat = await loadChat(chatId);
      await access.check(user, token, chat.wid);
      await repo.markRead(chatId, user.uid, at ?? now());
    },

    async authorizeTopic(user, token, topic) {
      try {
        if (topic.startsWith("chat:")) {
          const chat = await repo.getChat(topic.slice("chat:".length));
          if (!chat) return false;
          await access.check(user, token, chat.wid);
          return true;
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

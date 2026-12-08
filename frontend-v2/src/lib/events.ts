import {
  AgentRunSchema,
  AnnotationSchema,
  AutonomySettingsSchema,
  ChatSchema,
  EVENTS_PATH,
  LockSchema,
  MessageSchema,
  ProposalSchema,
  type ClientFrame,
  type ServerFrame,
} from "@texera-v2/protocol";
import { z } from "zod";

export type EventStatus = "connecting" | "open" | "closed";

/** Close code the server uses when the access token is missing, invalid or expired. */
export const AUTH_CLOSE_CODE = 4401;

/** The subset of the WebSocket API the client uses; lets tests inject a fake. */
export interface EventSocketLike {
  readyState: number;
  onopen: ((ev: Event) => void) | null;
  onclose: ((ev: { code: number }) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev: Event) => void) | null;
  send(data: string): void;
  close(): void;
}

export type EventSocketImpl = new (url: string) => EventSocketLike;

export interface EventSocketOptions {
  url: string;
  getToken(): string | null;
  onFrame(frame: ServerFrame): void;
  onStatus?(status: EventStatus): void;
  WebSocketImpl?: EventSocketImpl;
  reconnect?: { baseMs?: number; maxMs?: number };
  pingMs?: number;
}

export interface EventSocket {
  subscribe(topics: string[]): void;
  unsubscribe(topics: string[]): void;
  send(frame: ClientFrame): void;
  close(): void;
}

const OPEN = 1;
const DEFAULT_BASE_MS = 500;
const DEFAULT_MAX_MS = 10_000;
const DEFAULT_PING_MS = 25_000;

const SubscribedSchema = z.object({ type: z.literal("subscribed"), topics: z.array(z.string()) });
const MessageFrameSchema = z.object({
  type: z.enum(["message.created", "message.updated"]),
  topic: z.string(),
  message: MessageSchema,
});
const MessageDeletedSchema = z.object({
  type: z.literal("message.deleted"),
  topic: z.string(),
  chatId: z.string(),
  messageId: z.string(),
});
const MessageDeltaSchema = z.object({
  type: z.literal("message.delta"),
  topic: z.string(),
  chatId: z.string(),
  messageId: z.string(),
  textDelta: z.string(),
});
const ChatFrameSchema = z.object({
  type: z.enum(["chat.created", "chat.updated"]),
  topic: z.string(),
  chat: ChatSchema.omit({ unreadCount: true }),
});
const TypingSchema = z.object({
  type: z.literal("typing"),
  topic: z.string(),
  chatId: z.string(),
  threadRootId: z.string().nullable(),
  user: z.object({ uid: z.number().int(), name: z.string() }),
});
const PongSchema = z.object({ type: z.literal("pong") });
const ErrorFrameSchema = z.object({ type: z.literal("error"), message: z.string() });

const ProposalFrameSchema = z.object({
  type: z.enum(["proposal.created", "proposal.updated"]),
  topic: z.string(),
  proposal: ProposalSchema,
});
const LockAcquiredSchema = z.object({ type: z.literal("lock.acquired"), topic: z.string(), lock: LockSchema });
const LockReleasedSchema = z.object({
  type: z.literal("lock.released"),
  topic: z.string(),
  wid: z.number().int(),
  operatorId: z.string(),
});
const AnnotationFrameSchema = z.object({
  type: z.enum(["annotation.created", "annotation.updated"]),
  topic: z.string(),
  annotation: AnnotationSchema,
});
const SettingsUpdatedSchema = z.object({
  type: z.literal("settings.updated"),
  topic: z.string(),
  wid: z.number().int(),
  settings: AutonomySettingsSchema,
});

const RunFrameSchema = z.object({
  type: z.enum(["run.created", "run.updated"]),
  topic: z.string(),
  run: AgentRunSchema,
});

const ServerFrameSchema = z.union([
  SubscribedSchema,
  MessageFrameSchema,
  MessageDeletedSchema,
  MessageDeltaSchema,
  ChatFrameSchema,
  TypingSchema,
  PongSchema,
  ErrorFrameSchema,
  ProposalFrameSchema,
  LockAcquiredSchema,
  LockReleasedSchema,
  AnnotationFrameSchema,
  SettingsUpdatedSchema,
  RunFrameSchema,
]);

/** Validates a decoded server frame. Returns null for anything that does not match the protocol. */
export function parseServerFrame(raw: unknown): ServerFrame | null {
  const parsed = ServerFrameSchema.safeParse(raw);
  return parsed.success ? (parsed.data as ServerFrame) : null;
}

/** Backoff before reconnect attempt `attempt` (0-based): base * 2^attempt, capped at max. */
export function backoffDelay(attempt: number, baseMs: number, maxMs: number): number {
  return Math.min(maxMs, baseMs * 2 ** attempt);
}

/** Absolute WebSocket URL of the chat event endpoint for the page's origin. */
export function eventsUrl(location: Pick<Location, "protocol" | "host"> = window.location): string {
  const scheme = location.protocol === "https:" ? "wss:" : "ws:";
  return `${scheme}//${location.host}${EVENTS_PATH}`;
}

/**
 * Socket to the chat event endpoint. Subscriptions survive reconnects, reconnects back off
 * exponentially, and the socket stays closed after close() or an auth failure (close code 4401).
 */
export function createEventSocket(opts: EventSocketOptions): EventSocket {
  const WebSocketCtor: EventSocketImpl = opts.WebSocketImpl ?? (WebSocket as unknown as EventSocketImpl);
  const baseMs = opts.reconnect?.baseMs ?? DEFAULT_BASE_MS;
  const maxMs = opts.reconnect?.maxMs ?? DEFAULT_MAX_MS;
  const pingMs = opts.pingMs ?? DEFAULT_PING_MS;

  const topics = new Set<string>();
  let socket: EventSocketLike | null = null;
  let attempt = 0;
  let closedByUser = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let pingTimer: ReturnType<typeof setInterval> | null = null;

  const setStatus = (status: EventStatus) => opts.onStatus?.(status);

  function stopPing() {
    if (pingTimer !== null) clearInterval(pingTimer);
    pingTimer = null;
  }

  function sendRaw(sock: EventSocketLike, frame: ClientFrame) {
    sock.send(JSON.stringify(frame));
  }

  function connect() {
    reconnectTimer = null;
    if (closedByUser) return;

    const token = opts.getToken();
    if (!token) {
      // Without a token the server would refuse the socket; treat it like an auth failure.
      setStatus("closed");
      return;
    }

    const url = new URL(opts.url);
    url.searchParams.set("access-token", token);

    setStatus("connecting");
    const sock = new WebSocketCtor(url.toString());
    socket = sock;

    sock.onopen = () => {
      if (socket !== sock) return;
      attempt = 0;
      if (topics.size > 0) sendRaw(sock, { type: "subscribe", topics: [...topics] });
      stopPing();
      pingTimer = setInterval(() => {
        if (sock.readyState === OPEN) sendRaw(sock, { type: "ping" });
      }, pingMs);
      setStatus("open");
    };

    sock.onmessage = event => {
      if (socket !== sock) return;
      if (typeof event.data !== "string") return;
      let raw: unknown;
      try {
        raw = JSON.parse(event.data);
      } catch {
        return;
      }
      const frame = parseServerFrame(raw);
      if (frame) opts.onFrame(frame);
    };

    sock.onclose = ev => {
      if (socket !== sock) return;
      socket = null;
      stopPing();
      if (closedByUser) return; // close() already reported "closed"
      setStatus("closed");
      if (ev.code === AUTH_CLOSE_CODE) return;
      const delay = backoffDelay(attempt, baseMs, maxMs);
      attempt += 1;
      reconnectTimer = setTimeout(connect, delay);
    };

    sock.onerror = () => {
      // The close event follows and drives reconnection.
    };
  }

  connect();

  return {
    subscribe(next: string[]) {
      const added = next.filter(t => !topics.has(t));
      for (const t of added) topics.add(t);
      if (added.length > 0 && socket && socket.readyState === OPEN) {
        sendRaw(socket, { type: "subscribe", topics: added });
      }
    },
    unsubscribe(next: string[]) {
      const removed = next.filter(t => topics.has(t));
      for (const t of removed) topics.delete(t);
      if (removed.length > 0 && socket && socket.readyState === OPEN) {
        sendRaw(socket, { type: "unsubscribe", topics: removed });
      }
    },
    send(frame: ClientFrame) {
      if (socket && socket.readyState === OPEN) sendRaw(socket, frame);
    },
    close() {
      if (closedByUser) return;
      closedByUser = true;
      if (reconnectTimer !== null) clearTimeout(reconnectTimer);
      reconnectTimer = null;
      stopPing();
      const sock = socket;
      socket = null;
      sock?.close();
      setStatus("closed");
    },
  };
}

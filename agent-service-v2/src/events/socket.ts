import type { Server as HttpServer, IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import {
  ClientFrameSchema,
  chatTopic,
  EVENTS_PATH,
  type ClientFrame,
  type ServerFrame,
  type SessionUser,
} from "@texera-v2/protocol";
import { WebSocket, WebSocketServer } from "ws";
import { verifyToken } from "../auth/jwt";
import type { EventHub, HubClient } from "./hub";

/** WebSocket close code for a missing or invalid login token. */
export const CLOSE_UNAUTHORIZED = 4401;
/** Frames are small JSON objects; 64 KiB is generous for subscribe/typing/ping. */
export const MAX_FRAME_BYTES = 64 * 1024;
/** Topics one connection may hold at once. */
export const MAX_SUBSCRIPTIONS = 200;
/** A connection may send at most one typing frame per chat in this window; the rest are dropped. */
export const TYPING_INTERVAL_MS = 2000;
/** Server pings every connection this often; a connection that misses a whole round is terminated. */
export const HEARTBEAT_MS = 30_000;

export interface EventsDeps {
  hub: EventHub;
  jwtSecret: string;
  /** Decides whether the user may receive events of the topic (chat access, workflow access). */
  authorizeTopic(user: SessionUser, token: string, topic: string): Promise<boolean>;
  logger: { warn(obj: object, msg: string): void; info(obj: object, msg: string): void };
  /** Clock in milliseconds; injectable for the typing throttle. */
  now?: () => number;
  /** Heartbeat period; injectable for tests. */
  heartbeatMs?: number;
}

export interface EventsServer {
  close(): Promise<void>;
}

interface SocketState {
  alive: boolean;
}

/**
 * Serves WebSocket connections on EVENTS_PATH only. Other upgrade paths are left to their own listeners.
 * Connections authenticate with the `access-token` query parameter; each subscription is checked per topic.
 * Frames of one connection are handled strictly in arrival order, so subscribe/unsubscribe apply in order.
 */
export function startEvents(httpServer: HttpServer, deps: EventsDeps): EventsServer {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES });
  const sockets = new Map<WebSocket, SocketState>();
  const now = deps.now ?? Date.now;

  const onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname !== EVENTS_PATH) return;

    const token = url.searchParams.get("access-token") ?? "";
    void verifyToken(token, deps.jwtSecret)
      .then(user => {
        // The client may have gone away while the token was being verified.
        if (socket.destroyed) return;
        wss.handleUpgrade(req, socket, head, ws => {
          if (!user) {
            ws.close(CLOSE_UNAUTHORIZED, "unauthorized");
            return;
          }
          attach(ws, user, token);
        });
      })
      .catch(() => socket.destroy());
  };

  function attach(ws: WebSocket, user: SessionUser, token: string) {
    const state: SocketState = { alive: true };
    sockets.set(ws, state);
    ws.on("pong", () => {
      state.alive = true;
    });

    let closed = false;
    const subscribed = new Set<string>();
    const typingSentAt = new Map<string, number>();
    const client: HubClient = {
      send(frame) {
        if (!closed && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(frame));
      },
    };
    const reply = (frame: ServerFrame) => client.send(frame);

    // Frames run one at a time, so an awaited authorization cannot reorder a later unsubscribe.
    let chain: Promise<void> = Promise.resolve();
    const run = (fn: () => Promise<void> | void) => {
      chain = chain.then(fn).catch(err => deps.logger.warn({ err }, "event frame failed"));
    };

    async function subscribe(topics: string[]) {
      const allowed: string[] = [];
      let capped = false;
      for (const topic of topics) {
        if (closed) return;
        if (subscribed.has(topic)) {
          allowed.push(topic);
          continue;
        }
        if (subscribed.size >= MAX_SUBSCRIPTIONS) {
          capped = true;
          continue;
        }
        const ok = await deps.authorizeTopic(user, token, topic).catch(() => false);
        if (closed) return;
        if (!ok) continue;
        if (subscribed.size >= MAX_SUBSCRIPTIONS) {
          capped = true;
          continue;
        }
        subscribed.add(topic);
        deps.hub.subscribe(topic, client);
        allowed.push(topic);
      }
      if (capped) {
        reply({ type: "error", message: `A connection can hold at most ${MAX_SUBSCRIPTIONS} topics` });
      }
      reply({ type: "subscribed", topics: allowed });
    }

    function typing(frame: Extract<ClientFrame, { type: "typing" }>) {
      const topic = chatTopic(frame.chatId);
      if (!deps.hub.isSubscribed(topic, client)) return;
      const at = now();
      const last = typingSentAt.get(frame.chatId);
      if (last !== undefined && at - last < TYPING_INTERVAL_MS) return;
      typingSentAt.set(frame.chatId, at);
      deps.hub.publish(
        topic,
        {
          type: "typing",
          topic,
          chatId: frame.chatId,
          threadRootId: frame.threadRootId ?? null,
          user: { uid: user.uid, name: user.name },
        },
        client,
      );
    }

    ws.on("message", (data: Buffer | ArrayBuffer | Buffer[]) => {
      const bytes = Array.isArray(data) ? Buffer.concat(data) : Buffer.isBuffer(data) ? data : Buffer.from(data);
      let raw: unknown;
      try {
        raw = JSON.parse(bytes.toString("utf8"));
      } catch {
        run(() => reply({ type: "error", message: "Frame is not valid JSON" }));
        return;
      }
      const parsed = ClientFrameSchema.safeParse(raw);
      if (!parsed.success) {
        run(() => reply({ type: "error", message: "Unrecognized frame" }));
        return;
      }
      const frame = parsed.data;
      switch (frame.type) {
        case "subscribe":
          run(() => subscribe(frame.topics));
          break;
        case "unsubscribe":
          run(() => {
            for (const topic of frame.topics) {
              subscribed.delete(topic);
              deps.hub.unsubscribe(topic, client);
            }
          });
          break;
        case "typing":
          run(() => typing(frame));
          break;
        case "ping":
          run(() => reply({ type: "pong" }));
          break;
      }
    });

    ws.on("close", () => {
      closed = true;
      deps.hub.removeClient(client);
      subscribed.clear();
      sockets.delete(ws);
    });
    ws.on("error", () => ws.close());
  }

  const heartbeat = setInterval(() => {
    for (const [ws, state] of sockets) {
      if (!state.alive) {
        ws.terminate();
        continue;
      }
      state.alive = false;
      ws.ping();
    }
  }, deps.heartbeatMs ?? HEARTBEAT_MS);
  heartbeat.unref();

  httpServer.on("upgrade", onUpgrade);

  return {
    close: () =>
      new Promise<void>(resolve => {
        clearInterval(heartbeat);
        httpServer.off("upgrade", onUpgrade);
        for (const ws of sockets.keys()) ws.close(1001, "server shutting down");
        wss.close(() => resolve());
      }),
  };
}

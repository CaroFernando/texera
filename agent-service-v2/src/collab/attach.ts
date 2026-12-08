import type { Server as HttpServer, IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import type { Hocuspocus } from "@hocuspocus/server";
import { COLLAB_PATH, EVENTS_PATH } from "@texera-v2/protocol";
import { WebSocketServer } from "ws";

/** Builds a Fetch API Request from a Node request, which is what Hocuspocus expects for handleConnection. */
export function toWebRequest(req: IncomingMessage): Request {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    for (const item of Array.isArray(value) ? value : [value]) headers.append(key, item);
  }
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
  return new Request(url, { method: "GET", headers });
}

/**
 * Routes WebSocket upgrades on COLLAB_PATH to Hocuspocus; other upgrade paths are refused.
 * Returns a close function that stops accepting connections and closes the open ones.
 */
export function startCollab(httpServer: HttpServer, hocuspocus: Hocuspocus<any>): { close: () => Promise<void> } {
  // 16 MiB per message is plenty for workflow updates; the ws default (100 MiB) invites abuse.
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 });

  const onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const pathname = new URL(req.url ?? "/", "http://localhost").pathname;
    if (pathname !== COLLAB_PATH) {
      // Other WebSocket endpoints (e.g. /api/v2/events) attach their own upgrade handlers;
      // only reject paths that nobody serves.
      if (pathname !== EVENTS_PATH) socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, ws => {
      // Hocuspocus v4 does not listen on the socket itself: the integration forwards messages and close.
      const connection = hocuspocus.handleConnection(ws as never, toWebRequest(req));
      ws.on("message", (data: Buffer | ArrayBuffer | Buffer[]) => {
        const bytes = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as ArrayBuffer);
        connection.handleMessage(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
      });
      ws.on("close", (code: number, reason: Buffer) => connection.handleClose({ code, reason: reason.toString() }));
      ws.on("error", () => ws.close());
    });
  };

  httpServer.on("upgrade", onUpgrade);

  return {
    close: () =>
      new Promise<void>(resolve => {
        httpServer.off("upgrade", onUpgrade);
        // Write pending debounced stores before dropping connections (shutdown must not lose edits),
        // then wait (up to 5 s) for documents to finish storing and unload.
        hocuspocus.flushPendingStores();
        hocuspocus.closeConnections();
        const deadline = Date.now() + 5000;
        const waitForUnload = () => {
          if (hocuspocus.getDocumentsCount() === 0 || Date.now() > deadline) wss.close(() => resolve());
          else setTimeout(waitForUnload, 50);
        };
        waitForUnload();
      }),
  };
}

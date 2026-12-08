import { WSAPI_HEARTBEAT_MS, WSAPI_PATH, type WsapiEvent, type WsapiRequest } from "@texera-v2/protocol";

export type WsapiConnectionStatus = "connecting" | "connected" | "closed";

/** Pause before redialing after a dropped connection (Texera's Angular client uses the same 3 s). */
export const WSAPI_RECONNECT_MS = 3_000;

const OPEN = 1;

/** The subset of the WebSocket API the client uses; lets tests inject a fake. */
export interface WsapiSocketLike {
  readyState: number;
  onopen: ((ev: Event) => void) | null;
  onclose: ((ev: { code: number }) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev: Event) => void) | null;
  send(data: string): void;
  close(): void;
}

export type WsapiSocketImpl = new (url: string) => WsapiSocketLike;

export interface WsapiClientOptions {
  wid: number;
  uid: number;
  /** Computing unit to run on; omitted from the URL when undefined (the server then rejects execution requests). */
  cuid?: number;
  token: string;
  /** Absolute ws(s) URL without query. Defaults to the page's origin plus WSAPI_PATH. */
  url?: string;
  WebSocketImpl?: WsapiSocketImpl;
}

export interface WsapiClient {
  /** Sends a request. Returns false (and drops it) when the socket is not open. */
  send(request: WsapiRequest): boolean;
  /** Registers a listener for decoded server events. Returns an unsubscribe function. */
  onEvent(listener: (event: WsapiEvent) => void): () => void;
  /** Registers a listener for connection status changes. Returns an unsubscribe function. */
  onStatus(listener: (status: WsapiConnectionStatus) => void): () => void;
  /** Stops heartbeats and reconnects and closes the socket. Idempotent. */
  close(): void;
}

/** ws(s)://<host>/wsapi/workflow-websocket for the given location. */
export function wsapiUrl(location: Pick<Location, "protocol" | "host"> = window.location): string {
  const scheme = location.protocol === "https:" ? "wss:" : "ws:";
  return `${scheme}//${location.host}${WSAPI_PATH}`;
}

/** Decodes one frame. Anything that is not a JSON object with a string `type` is dropped (null). */
export function parseWsapiEvent(raw: unknown): WsapiEvent | null {
  if (typeof raw !== "string") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  if (typeof (parsed as { type?: unknown }).type !== "string") return null;
  return parsed as WsapiEvent;
}

/**
 * Connection to a computing unit's /wsapi endpoint for one workflow.
 *
 * Heartbeats go out every WSAPI_HEARTBEAT_MS while open. A dropped connection is redialed after
 * WSAPI_RECONNECT_MS, but only when the socket had delivered something: a socket the server closes before
 * sending anything is treated as refused and is not retried.
 */
export function createWsapiClient(opts: WsapiClientOptions): WsapiClient {
  const WebSocketCtor: WsapiSocketImpl = opts.WebSocketImpl ?? (WebSocket as unknown as WsapiSocketImpl);
  const eventListeners = new Set<(event: WsapiEvent) => void>();
  const statusListeners = new Set<(status: WsapiConnectionStatus) => void>();

  let socket: WsapiSocketLike | null = null;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let closedByUser = false;

  const setStatus = (status: WsapiConnectionStatus) => {
    for (const listener of statusListeners) listener(status);
  };

  function stopHeartbeat() {
    if (heartbeatTimer !== null) clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }

  function sendOn(sock: WsapiSocketLike, request: WsapiRequest) {
    sock.send(JSON.stringify(request));
  }

  function connect() {
    reconnectTimer = null;
    if (closedByUser) return;

    const url = new URL(opts.url ?? wsapiUrl());
    url.searchParams.set("wid", String(opts.wid));
    url.searchParams.set("uid", String(opts.uid));
    if (opts.cuid !== undefined) url.searchParams.set("cuid", String(opts.cuid));
    if (opts.token) url.searchParams.set("access-token", opts.token);

    setStatus("connecting");
    const sock = new WebSocketCtor(url.toString());
    socket = sock;
    let receivedAny = false;

    sock.onopen = () => {
      if (socket !== sock) return;
      stopHeartbeat();
      heartbeatTimer = setInterval(() => {
        if (sock.readyState === OPEN) sendOn(sock, { type: "HeartBeatRequest" });
      }, WSAPI_HEARTBEAT_MS);
      sendOn(sock, { type: "HeartBeatRequest" });
      setStatus("connected");
    };

    sock.onmessage = event => {
      if (socket !== sock) return;
      receivedAny = true;
      const decoded = parseWsapiEvent(event.data);
      if (decoded) for (const listener of eventListeners) listener(decoded);
    };

    sock.onclose = () => {
      if (socket !== sock) return;
      socket = null;
      stopHeartbeat();
      if (closedByUser) return;
      setStatus("closed");
      if (receivedAny) reconnectTimer = setTimeout(connect, WSAPI_RECONNECT_MS);
    };

    sock.onerror = () => {
      // The close event that follows drives status and reconnection.
    };
  }

  connect();

  return {
    send(request) {
      if (!socket || socket.readyState !== OPEN) return false;
      sendOn(socket, request);
      return true;
    },
    onEvent(listener) {
      eventListeners.add(listener);
      return () => {
        eventListeners.delete(listener);
      };
    },
    onStatus(listener) {
      statusListeners.add(listener);
      return () => {
        statusListeners.delete(listener);
      };
    },
    close() {
      if (closedByUser) return;
      closedByUser = true;
      if (reconnectTimer !== null) clearTimeout(reconnectTimer);
      reconnectTimer = null;
      stopHeartbeat();
      const sock = socket;
      socket = null;
      sock?.close();
      setStatus("closed");
    },
  };
}

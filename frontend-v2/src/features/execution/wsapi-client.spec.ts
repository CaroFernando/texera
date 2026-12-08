import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WsapiEvent } from "@texera-v2/protocol";
import {
  createWsapiClient,
  parseWsapiEvent,
  WSAPI_RECONNECT_MS,
  wsapiUrl,
  type WsapiSocketLike,
  type WsapiConnectionStatus,
} from "./wsapi-client";

const OPEN = 1;
const CLOSED = 3;
const HEARTBEAT_MS = 10_000;

class FakeSocket implements WsapiSocketLike {
  static instances: FakeSocket[] = [];
  readyState = 0;
  sent: string[] = [];
  onopen: ((ev: Event) => void) | null = null;
  onclose: ((ev: { code: number }) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  closeCalls = 0;
  readonly url: string;

  constructor(url: string) {
    this.url = url;
    FakeSocket.instances.push(this);
  }

  send(data: string) {
    this.sent.push(data);
  }

  close() {
    this.closeCalls += 1;
    this.readyState = CLOSED;
  }

  open() {
    this.readyState = OPEN;
    this.onopen?.(new Event("open"));
  }

  receive(data: unknown) {
    this.onmessage?.({ data });
  }

  /** Server closes the socket. */
  drop(code = 1006) {
    this.readyState = CLOSED;
    this.onclose?.({ code });
  }
}

const last = () => FakeSocket.instances[FakeSocket.instances.length - 1];
const sentTypes = (sock: FakeSocket) => sock.sent.map(s => (JSON.parse(s) as { type: string }).type);

function makeClient(extra: Partial<Parameters<typeof createWsapiClient>[0]> = {}) {
  return createWsapiClient({
    wid: 5,
    uid: 1,
    cuid: 3,
    token: "tok",
    url: "ws://host.test/wsapi/workflow-websocket",
    WebSocketImpl: FakeSocket,
    ...extra,
  });
}

describe("createWsapiClient", () => {
  beforeEach(() => {
    FakeSocket.instances = [];
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("dials the endpoint with wid, uid, cuid and access token", () => {
    makeClient();
    const url = new URL(last().url);
    expect(url.origin + url.pathname).toBe("ws://host.test/wsapi/workflow-websocket");
    expect(url.searchParams.get("wid")).toBe("5");
    expect(url.searchParams.get("uid")).toBe("1");
    expect(url.searchParams.get("cuid")).toBe("3");
    expect(url.searchParams.get("access-token")).toBe("tok");
  });

  it("omits cuid and access-token when not given", () => {
    makeClient({ cuid: undefined, token: "" });
    const url = new URL(last().url);
    expect(url.searchParams.has("cuid")).toBe(false);
    expect(url.searchParams.has("access-token")).toBe(false);
  });

  it("reports connecting, then connected on open with an immediate heartbeat", () => {
    const client = makeClient();
    const statuses: WsapiConnectionStatus[] = [];
    client.onStatus(s => statuses.push(s));
    last().open();
    expect(statuses).toEqual(["connected"]);
    expect(sentTypes(last())).toEqual(["HeartBeatRequest"]);
  });

  it("sends a heartbeat every 10 seconds while open", () => {
    makeClient();
    last().open();
    vi.advanceTimersByTime(HEARTBEAT_MS * 3);
    expect(sentTypes(last())).toEqual(["HeartBeatRequest", "HeartBeatRequest", "HeartBeatRequest", "HeartBeatRequest"]);
  });

  it("stops heartbeats when the socket drops", () => {
    makeClient();
    last().open();
    last().drop();
    const before = last().sent.length;
    vi.advanceTimersByTime(HEARTBEAT_MS * 2);
    expect(last().sent.length).toBe(before);
  });

  it("does not reconnect when the server closed before sending anything", () => {
    makeClient();
    last().drop(1000);
    vi.advanceTimersByTime(WSAPI_RECONNECT_MS * 10);
    expect(FakeSocket.instances).toHaveLength(1);
  });

  it("reconnects after 3 seconds once the socket has received something", () => {
    const client = makeClient();
    const statuses: WsapiConnectionStatus[] = [];
    client.onStatus(s => statuses.push(s));
    last().open();
    last().receive(JSON.stringify({ type: "HeartBeatResponse" }));
    last().drop();

    vi.advanceTimersByTime(WSAPI_RECONNECT_MS - 1);
    expect(FakeSocket.instances).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.instances).toHaveLength(2);
    expect(statuses).toEqual(["connected", "closed", "connecting"]);
  });

  it("sends a heartbeat right after a reconnect opens", () => {
    makeClient();
    last().open();
    last().receive(JSON.stringify({ type: "HeartBeatResponse" }));
    last().drop();
    vi.advanceTimersByTime(WSAPI_RECONNECT_MS);
    last().open();
    expect(sentTypes(last())).toEqual(["HeartBeatRequest"]);
  });

  it("decodes events and delivers them to every listener", () => {
    const client = makeClient();
    const a: WsapiEvent[] = [];
    const b: WsapiEvent[] = [];
    client.onEvent(e => a.push(e));
    client.onEvent(e => b.push(e));
    last().open();
    last().receive(JSON.stringify({ type: "WorkflowStateEvent", state: "Running" }));
    expect(a).toEqual([{ type: "WorkflowStateEvent", state: "Running" }]);
    expect(b).toEqual(a);
  });

  it("drops invalid frames without throwing or notifying listeners", () => {
    const client = makeClient();
    const events: WsapiEvent[] = [];
    client.onEvent(e => events.push(e));
    last().open();
    last().receive("not json{");
    last().receive(42);
    last().receive(JSON.stringify([1, 2]));
    last().receive(JSON.stringify({ state: "Running" }));
    expect(events).toEqual([]);
  });

  it("stops delivering to a listener after it unsubscribes", () => {
    const client = makeClient();
    const seen: WsapiEvent[] = [];
    const off = client.onEvent(e => seen.push(e));
    last().open();
    off();
    last().receive(JSON.stringify({ type: "HeartBeatResponse" }));
    expect(seen).toEqual([]);
  });

  it("send() writes JSON when open and returns false when not", () => {
    const client = makeClient();
    expect(client.send({ type: "WorkflowPauseRequest" })).toBe(false);
    last().open();
    expect(client.send({ type: "WorkflowPauseRequest" })).toBe(true);
    expect(last().sent.at(-1)).toBe(JSON.stringify({ type: "WorkflowPauseRequest" }));
  });

  it("close() stops heartbeats and reconnects, reports closed, and is idempotent", () => {
    const client = makeClient();
    const statuses: WsapiConnectionStatus[] = [];
    client.onStatus(s => statuses.push(s));
    last().open();
    last().receive(JSON.stringify({ type: "HeartBeatResponse" }));

    client.close();
    client.close();
    expect(last().closeCalls).toBe(1);
    expect(statuses).toEqual(["connected", "closed"]);

    vi.advanceTimersByTime(HEARTBEAT_MS * 3);
    expect(FakeSocket.instances).toHaveLength(1);
    expect(client.send({ type: "HeartBeatRequest" })).toBe(false);
  });

  it("close() cancels a pending reconnect", () => {
    const client = makeClient();
    last().open();
    last().receive(JSON.stringify({ type: "HeartBeatResponse" }));
    last().drop();
    client.close();
    vi.advanceTimersByTime(WSAPI_RECONNECT_MS * 2);
    expect(FakeSocket.instances).toHaveLength(1);
  });

  it("ignores events from a socket that has been replaced", () => {
    const client = makeClient();
    const events: WsapiEvent[] = [];
    client.onEvent(e => events.push(e));
    const first = last();
    first.open();
    first.receive(JSON.stringify({ type: "HeartBeatResponse" }));
    first.drop();
    vi.advanceTimersByTime(WSAPI_RECONNECT_MS);
    last().open();
    first.receive(JSON.stringify({ type: "WorkflowStateEvent", state: "Completed" }));
    expect(events).toEqual([{ type: "HeartBeatResponse" }]);
  });
});

describe("parseWsapiEvent", () => {
  it("accepts a JSON object with a string type", () => {
    expect(parseWsapiEvent('{"type":"WorkflowStateEvent","state":"Running"}')).toEqual({
      type: "WorkflowStateEvent",
      state: "Running",
    });
  });

  it.each([
    ["non-string input", 5],
    ["malformed JSON", "{"],
    ["a JSON array", "[]"],
    ["a JSON null", "null"],
    ["an object without a type", '{"state":"Running"}'],
    ["an object with a non-string type", '{"type":3}'],
  ])("rejects %s", (_label, raw) => {
    expect(parseWsapiEvent(raw)).toBeNull();
  });
});

describe("wsapiUrl", () => {
  it("uses ws for http pages and wss for https pages", () => {
    expect(wsapiUrl({ protocol: "http:", host: "localhost:5173" })).toBe(
      "ws://localhost:5173/wsapi/workflow-websocket",
    );
    expect(wsapiUrl({ protocol: "https:", host: "texera.test" })).toBe("wss://texera.test/wsapi/workflow-websocket");
  });
});

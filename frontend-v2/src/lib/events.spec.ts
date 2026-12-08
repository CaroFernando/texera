import { makeMessage } from "@/features/chat-data/test-fixtures";
import { makeAnnotation, makeLock, makeProposal, makeRun, makeState } from "@/features/workflow-state/test-fixtures";
import type { ServerFrame } from "@texera-v2/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEventSocket, eventsUrl, type EventSocketLike, type EventStatus } from "./events";

class FakeSocket implements EventSocketLike {
  static instances: FakeSocket[] = [];
  readyState = 0;
  onopen: ((ev: Event) => void) | null = null;
  onclose: ((ev: { code: number }) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  sent: string[] = [];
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
    this.readyState = 3;
  }

  open() {
    this.readyState = 1;
    this.onopen?.(new Event("open"));
  }

  receive(data: unknown) {
    this.onmessage?.({ data });
  }

  /** Server-side drop with the given close code. */
  drop(code = 1006) {
    this.readyState = 3;
    this.onclose?.({ code });
  }

  sentFrames() {
    return this.sent.map(s => JSON.parse(s) as Record<string, unknown>);
  }
}

const URL_BASE = "ws://localhost:3002/api/v2/events";

function setup(overrides: Partial<Parameters<typeof createEventSocket>[0]> = {}) {
  const frames: ServerFrame[] = [];
  const statuses: EventStatus[] = [];
  const socket = createEventSocket({
    url: URL_BASE,
    getToken: () => "tok-1",
    onFrame: f => frames.push(f),
    onStatus: s => statuses.push(s),
    WebSocketImpl: FakeSocket,
    ...overrides,
  });
  return { socket, frames, statuses };
}

const latest = () => FakeSocket.instances[FakeSocket.instances.length - 1]!;

describe("createEventSocket", () => {
  beforeEach(() => {
    FakeSocket.instances = [];
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("connects with the token in the access-token query parameter", () => {
    setup();
    expect(FakeSocket.instances).toHaveLength(1);
    const url = new URL(latest().url);
    expect(url.origin + url.pathname).toBe(URL_BASE);
    expect(url.searchParams.get("access-token")).toBe("tok-1");
  });

  it("reports connecting, then open", () => {
    const { statuses } = setup();
    expect(statuses).toEqual(["connecting"]);
    latest().open();
    expect(statuses).toEqual(["connecting", "open"]);
  });

  it("subscribes on open and sends new subscriptions straight away", () => {
    const { socket } = setup();
    socket.subscribe(["workflow:7"]);
    latest().open();
    expect(latest().sentFrames()).toEqual([{ type: "subscribe", topics: ["workflow:7"] }]);

    socket.subscribe(["chat:c1"]);
    expect(latest().sentFrames().at(-1)).toEqual({ type: "subscribe", topics: ["chat:c1"] });
  });

  it("sends unsubscribe frames for topics that were subscribed", () => {
    const { socket } = setup();
    socket.subscribe(["chat:c1"]);
    latest().open();
    socket.unsubscribe(["chat:c1"]);
    expect(latest().sentFrames().at(-1)).toEqual({ type: "unsubscribe", topics: ["chat:c1"] });
  });

  it("re-sends every subscription after a reconnect", () => {
    const { socket } = setup();
    socket.subscribe(["workflow:7", "chat:c1"]);
    latest().open();
    latest().drop();
    vi.advanceTimersByTime(500);
    expect(FakeSocket.instances).toHaveLength(2);
    latest().open();
    expect(latest().sentFrames()).toEqual([{ type: "subscribe", topics: ["workflow:7", "chat:c1"] }]);
  });

  it("does not send frames on a socket that is not open", () => {
    const { socket } = setup();
    socket.subscribe(["chat:c1"]);
    socket.send({ type: "typing", chatId: "c1" });
    expect(latest().sent).toEqual([]);
  });

  it("backs off exponentially from 500 ms, capped at 10 s", () => {
    setup();
    const delays = [500, 1000, 2000, 4000, 8000, 10_000, 10_000];
    for (const delay of delays) {
      latest().drop();
      vi.advanceTimersByTime(delay - 1);
      const before = FakeSocket.instances.length;
      vi.advanceTimersByTime(1);
      expect(FakeSocket.instances.length).toBe(before + 1);
    }
  });

  it("resets the backoff after a successful open", () => {
    setup();
    latest().drop();
    vi.advanceTimersByTime(500);
    latest().drop();
    vi.advanceTimersByTime(1000);
    latest().open();
    latest().drop();
    const before = FakeSocket.instances.length;
    vi.advanceTimersByTime(499);
    expect(FakeSocket.instances.length).toBe(before);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.instances.length).toBe(before + 1);
  });

  it("does not reconnect after close()", () => {
    const { socket, statuses } = setup();
    latest().open();
    latest().drop();
    socket.close();
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.instances).toHaveLength(1);
    expect(statuses.at(-1)).toBe("closed");
  });

  it("closes the live socket on close() and reports closed once", () => {
    const { socket, statuses } = setup();
    latest().open();
    socket.close();
    expect(latest().closeCalls).toBe(1);
    expect(statuses.filter(s => s === "closed")).toHaveLength(1);
  });

  it("does not reconnect after an auth failure (close code 4401)", () => {
    const { statuses } = setup();
    latest().open();
    latest().drop(4401);
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.instances).toHaveLength(1);
    expect(statuses.at(-1)).toBe("closed");
  });

  it("reports closed and does not connect when there is no token", () => {
    const { statuses } = setup({ getToken: () => null });
    expect(FakeSocket.instances).toHaveLength(0);
    expect(statuses).toEqual(["closed"]);
  });

  it("pings every 25 s while open", () => {
    setup();
    latest().open();
    vi.advanceTimersByTime(24_999);
    expect(latest().sent).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(latest().sentFrames()).toEqual([{ type: "ping" }]);
    vi.advanceTimersByTime(25_000);
    expect(latest().sentFrames()).toEqual([{ type: "ping" }, { type: "ping" }]);
  });

  it("stops pinging after the socket drops", () => {
    setup();
    latest().open();
    latest().drop();
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.instances[0]!.sent).toEqual([]);
  });

  it("delivers valid frames and ignores unparseable or unknown ones", () => {
    const { frames } = setup();
    latest().open();
    const message = makeMessage({ id: "m1" });
    latest().receive("{not json");
    latest().receive(JSON.stringify({ type: "nonsense" }));
    latest().receive(JSON.stringify({ type: "message.created", topic: "chat:c1", message: { id: "m1" } }));
    latest().receive(JSON.stringify({ type: "message.created", topic: "chat:c1", message }));
    latest().receive(JSON.stringify({ type: "pong" }));
    expect(frames.map(f => f.type)).toEqual(["message.created", "pong"]);
  });

  it("uses a custom reconnect base and cap", () => {
    setup({ reconnect: { baseMs: 100, maxMs: 200 } });
    const delays = [100, 200, 200];
    for (const delay of delays) {
      latest().drop();
      const before = FakeSocket.instances.length;
      vi.advanceTimersByTime(delay - 1);
      expect(FakeSocket.instances.length).toBe(before);
      vi.advanceTimersByTime(1);
      expect(FakeSocket.instances.length).toBe(before + 1);
    }
  });

  it("uses a custom ping interval", () => {
    setup({ pingMs: 1_000 });
    latest().open();
    vi.advanceTimersByTime(1_000);
    expect(latest().sentFrames()).toEqual([{ type: "ping" }]);
  });
});

describe("eventsUrl", () => {
  it("uses ws for http pages and wss for https pages", () => {
    expect(eventsUrl({ protocol: "http:", host: "localhost:5173" })).toBe("ws://localhost:5173/api/v2/events");
    expect(eventsUrl({ protocol: "https:", host: "texera.example" })).toBe("wss://texera.example/api/v2/events");
  });
});

describe("message.delta frames", () => {
  beforeEach(() => {
    FakeSocket.instances = [];
  });

  it("parses delta frames and delivers them", () => {
    const { frames } = setup();
    latest().open();
    latest().receive(
      JSON.stringify({ type: "message.delta", topic: "chat:c1", chatId: "c1", messageId: "a1", textDelta: "Hi" }),
    );
    expect(frames).toEqual([
      { type: "message.delta", topic: "chat:c1", chatId: "c1", messageId: "a1", textDelta: "Hi" },
    ]);
  });

  it("drops a delta frame without a textDelta", () => {
    const { frames } = setup();
    latest().open();
    latest().receive(JSON.stringify({ type: "message.delta", topic: "chat:c1", chatId: "c1", messageId: "a1" }));
    expect(frames).toEqual([]);
  });
});

describe("workflow frames", () => {
  beforeEach(() => {
    FakeSocket.instances = [];
  });

  it("parses proposal, lock, annotation and settings frames", () => {
    const { frames } = setup();
    latest().open();
    const proposal = makeProposal({ id: "p1" });
    const lock = makeLock({ operatorId: "op1" });
    const annotation = makeAnnotation({ id: "n1" });
    const settings = makeState().settings;
    latest().receive(JSON.stringify({ type: "proposal.created", topic: "workflow:7", proposal }));
    latest().receive(JSON.stringify({ type: "lock.acquired", topic: "workflow:7", lock }));
    latest().receive(JSON.stringify({ type: "lock.released", topic: "workflow:7", wid: 7, operatorId: "op1" }));
    latest().receive(JSON.stringify({ type: "annotation.updated", topic: "workflow:7", annotation }));
    latest().receive(JSON.stringify({ type: "settings.updated", topic: "workflow:7", wid: 7, settings }));
    expect(frames.map(f => f.type)).toEqual([
      "proposal.created",
      "lock.acquired",
      "lock.released",
      "annotation.updated",
      "settings.updated",
    ]);
    expect(frames[0]).toMatchObject({ proposal: { id: "p1", number: 1 } });
  });

  it("drops a proposal frame that does not match the protocol", () => {
    const { frames } = setup();
    latest().open();
    latest().receive(JSON.stringify({ type: "proposal.created", topic: "workflow:7", proposal: { id: "p1" } }));
    expect(frames).toEqual([]);
  });
});

describe("run frames", () => {
  beforeEach(() => {
    FakeSocket.instances = [];
  });

  it("parses run.created and run.updated frames", () => {
    const { frames } = setup();
    latest().open();
    const run = makeRun({ id: "r1" });
    latest().receive(JSON.stringify({ type: "run.created", topic: "workflow:7", run }));
    latest().receive(JSON.stringify({ type: "run.updated", topic: "workflow:7", run: { ...run, status: "running" } }));
    expect(frames.map(f => f.type)).toEqual(["run.created", "run.updated"]);
    expect(frames[1]).toMatchObject({ run: { id: "r1", status: "running" } });
  });

  it("drops a run frame that does not match the protocol", () => {
    const { frames } = setup();
    latest().open();
    latest().receive(JSON.stringify({ type: "run.updated", topic: "workflow:7", run: { id: "r1" } }));
    expect(frames).toEqual([]);
  });
});

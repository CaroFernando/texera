import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { SignJWT } from "jose";
import { chatTopic, type ServerFrame, type SessionUser } from "@texera-v2/protocol";
import { makeUser, TEST_SECRET } from "../chat/testkit";
import { createEventHub, type EventHub } from "./hub";
import { MAX_SUBSCRIPTIONS, startEvents, TYPING_INTERVAL_MS, type EventsDeps, type EventsServer } from "./socket";

const quietLogger = { warn: () => {}, info: () => {} };
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

type Authorize = (user: SessionUser, token: string, topic: string) => Promise<boolean>;

/** Only `chat:secret` is denied; every other topic is allowed for any user. */
const allowAllButSecret: Authorize = async (_user, _token, topic) => topic !== "chat:secret";

interface Client {
  ws: WebSocket;
  send(frame: unknown): void;
  next(): Promise<any>;
  closed: Promise<{ code: number }>;
}

let server: Server;
let events: EventsServer;
let hub: EventHub;
let port: number;
let eventsClosed = false;
const clients: Client[] = [];

/** Starts a fresh HTTP server with the events socket on it; tests may pass their own deps. */
async function boot(overrides: Partial<EventsDeps> = {}) {
  hub = createEventHub();
  server = createServer((_req, res) => res.end());
  eventsClosed = false;
  events = startEvents(server, {
    hub,
    jwtSecret: TEST_SECRET,
    authorizeTopic: allowAllButSecret,
    logger: quietLogger,
    ...overrides,
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", () => resolve()));
  port = (server.address() as AddressInfo).port;
}

/** Closes the events server once, so a test may close it early. */
async function closeEvents() {
  if (eventsClosed) return;
  eventsClosed = true;
  await events.close();
}

beforeEach(async () => {
  await boot();
});

afterEach(async () => {
  for (const c of clients.splice(0)) c.ws.terminate();
  await closeEvents();
  await new Promise<void>(resolve => server.close(() => resolve()));
});

/** Opens a WebSocket with a queue of incoming frames. Resolves once the connection is open or closed. */
async function connect(token: string | null, opts: { autoPong?: boolean } = {}): Promise<Client> {
  const query = token === null ? "" : `?access-token=${encodeURIComponent(token)}`;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/v2/events${query}`, { autoPong: opts.autoPong ?? true });
  const inbox: any[] = [];
  const waiters: ((frame: any) => void)[] = [];
  ws.on("message", raw => {
    const frame = JSON.parse(raw.toString());
    const waiter = waiters.shift();
    if (waiter) waiter(frame);
    else inbox.push(frame);
  });
  const closed = new Promise<{ code: number }>(resolve => ws.on("close", code => resolve({ code })));
  const client: Client = {
    ws,
    send: frame => ws.send(typeof frame === "string" ? frame : JSON.stringify(frame)),
    next: () => (inbox.length > 0 ? Promise.resolve(inbox.shift()) : new Promise(r => waiters.push(r))),
    closed,
  };
  clients.push(client);
  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
    ws.once("close", () => resolve());
  });
  return client;
}

/** Sends a ping and waits for the pong: proves every frame sent before it has been handled. */
async function sync(c: Client) {
  c.send({ type: "ping" });
  expect(await c.next()).toEqual({ type: "pong" });
}

const user = async (uid: number) => (await makeUser(uid, `user${uid}`)).token;

describe("connecting", () => {
  it("accepts a valid login token and answers pings", async () => {
    const c = await connect(await user(1));
    c.send({ type: "ping" });
    expect(await c.next()).toEqual({ type: "pong" });
  });

  it("closes with 4401 when the token is missing", async () => {
    const c = await connect(null);
    expect((await c.closed).code).toBe(4401);
  });

  it("closes with 4401 for a token signed with another secret", async () => {
    const bad = await new SignJWT({ userId: 1, sub: "x" })
      .setProtectedHeader({ alg: "HS256" })
      .sign(new TextEncoder().encode("another-secret-0123456789abcdef"));
    const c = await connect(bad);
    expect((await c.closed).code).toBe(4401);
  });
});

describe("subscriptions", () => {
  it("subscribes to allowed topics only and reports exactly those", async () => {
    const c = await connect(await user(1));
    c.send({ type: "subscribe", topics: ["chat:ok", "chat:secret", "workflow:7"] });
    expect(await c.next()).toEqual({ type: "subscribed", topics: ["chat:ok", "workflow:7"] });
    hub.publish("chat:secret", { type: "pong" });
    await sync(c); // nothing was delivered on the denied topic
  });

  it("delivers hub.publish only to subscribers of the topic", async () => {
    const subscriber = await connect(await user(1));
    const bystander = await connect(await user(2));
    subscriber.send({ type: "subscribe", topics: ["chat:ok"] });
    await subscriber.next();
    await sync(bystander);

    const frame: ServerFrame = { type: "chat.created", topic: "chat:ok", chat: {} as never };
    hub.publish("chat:ok", frame);
    expect(await subscriber.next()).toEqual(frame);

    await sync(bystander); // the bystander got nothing: its next frame is still the pong
    hub.publish("chat:other", frame);
    await sync(subscriber); // nothing for an unrelated topic
  });

  it("stops delivery after unsubscribe", async () => {
    const c = await connect(await user(1));
    c.send({ type: "subscribe", topics: ["chat:ok"] });
    await c.next();
    c.send({ type: "unsubscribe", topics: ["chat:ok"] });
    await sync(c);
    hub.publish("chat:ok", { type: "pong" });
    await sync(c);
  });

  it("stops delivery to a connection that closed", async () => {
    const c = await connect(await user(1));
    c.send({ type: "subscribe", topics: ["chat:ok"] });
    await c.next();
    c.ws.close();
    await c.closed;
    expect(() => hub.publish("chat:ok", { type: "pong" })).not.toThrow();
  });

  it("applies subscribe and unsubscribe in the order the frames arrived", async () => {
    const c = await connect(await user(1));
    c.send({ type: "subscribe", topics: ["chat:ok"] });
    c.send({ type: "unsubscribe", topics: ["chat:ok"] });
    c.send({ type: "subscribe", topics: ["chat:ok", "workflow:7"] });
    expect(await c.next()).toEqual({ type: "subscribed", topics: ["chat:ok"] });
    expect(await c.next()).toEqual({ type: "subscribed", topics: ["chat:ok", "workflow:7"] });
    expect(hub.subscriberCount("chat:ok")).toBe(1);
  });

  it("does not subscribe a socket that closed while its authorization was pending", async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => (release = resolve));
    await closeEvents();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await boot({
      authorizeTopic: async (_u, _t, topic) => {
        await gate;
        return topic === "chat:ok";
      },
    });

    const c = await connect(await user(1));
    c.send({ type: "subscribe", topics: ["chat:ok"] });
    await sleep(20); // the authorization is now pending on the gate
    c.ws.close();
    await c.closed;
    await sleep(20);
    release();
    await sleep(50);
    expect(hub.subscriberCount("chat:ok")).toBe(0);
  });

  it("caps a connection at MAX_SUBSCRIPTIONS topics and explains the refusal", async () => {
    const c = await connect(await user(1));
    const topics = (from: number, count: number) => Array.from({ length: count }, (_, i) => `chat:t${from + i}`);
    for (let batch = 0; batch < MAX_SUBSCRIPTIONS / 50; batch++) {
      c.send({ type: "subscribe", topics: topics(batch * 50, 50) });
      expect((await c.next()).type).toBe("subscribed");
    }
    c.send({ type: "subscribe", topics: ["chat:extra"] });
    expect(await c.next()).toEqual({
      type: "error",
      message: `A connection can hold at most ${MAX_SUBSCRIPTIONS} topics`,
    });
    expect(await c.next()).toEqual({ type: "subscribed", topics: [] });
    expect(hub.subscriberCount("chat:extra")).toBe(0);
    expect(hub.subscriberCount("chat:t0")).toBe(1);
  });

  it("re-subscribing to an already held topic does not count against the cap", async () => {
    const c = await connect(await user(1));
    for (let batch = 0; batch < MAX_SUBSCRIPTIONS / 50; batch++) {
      c.send({ type: "subscribe", topics: Array.from({ length: 50 }, (_, i) => `chat:b${batch}-${i}`) });
      await c.next();
    }
    c.send({ type: "subscribe", topics: ["chat:b0-0"] });
    expect(await c.next()).toEqual({ type: "subscribed", topics: ["chat:b0-0"] });
  });
});

describe("typing", () => {
  it("reaches the other subscriber of the chat but not the sender", async () => {
    const sender = await connect(await user(1));
    const other = await connect(await user(2));
    for (const c of [sender, other]) {
      c.send({ type: "subscribe", topics: ["chat:ok"] });
      await c.next();
    }
    sender.send({ type: "typing", chatId: "ok", threadRootId: null });
    expect(await other.next()).toEqual({
      type: "typing",
      topic: chatTopic("ok"),
      chatId: "ok",
      threadRootId: null,
      user: { uid: 1, name: "user1" },
    });
    await sync(sender); // the sender got nothing back
  });

  it("carries the thread root for thread typing", async () => {
    const sender = await connect(await user(1));
    const other = await connect(await user(2));
    for (const c of [sender, other]) {
      c.send({ type: "subscribe", topics: ["chat:ok"] });
      await c.next();
    }
    sender.send({ type: "typing", chatId: "ok", threadRootId: "root-1" });
    expect((await other.next()).threadRootId).toBe("root-1");
  });

  it("is dropped when the sender is not subscribed to the chat", async () => {
    const sender = await connect(await user(1));
    const other = await connect(await user(2));
    other.send({ type: "subscribe", topics: ["chat:ok"] });
    await other.next();
    sender.send({ type: "typing", chatId: "ok", threadRootId: null });
    await sync(other);
  });

  it("sends at most one typing frame per chat per interval and drops the rest", async () => {
    let clock = 0;
    await closeEvents();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await boot({ now: () => clock });

    const sender = await connect(await user(1));
    const other = await connect(await user(2));
    for (const c of [sender, other]) {
      c.send({ type: "subscribe", topics: ["chat:ok"] });
      await c.next();
    }
    sender.send({ type: "typing", chatId: "ok", threadRootId: null });
    expect((await other.next()).threadRootId).toBeNull();

    clock = TYPING_INTERVAL_MS - 1;
    sender.send({ type: "typing", chatId: "ok", threadRootId: "dropped" });
    await sync(sender);
    await sync(other);
    expect(hub.subscriberCount(chatTopic("ok"))).toBe(2);

    clock = TYPING_INTERVAL_MS;
    sender.send({ type: "typing", chatId: "ok", threadRootId: "sent" });
    expect((await other.next()).threadRootId).toBe("sent");
  });

  it("throttles each chat separately", async () => {
    let clock = 0;
    await closeEvents();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await boot({ now: () => clock });

    const sender = await connect(await user(1));
    const other = await connect(await user(2));
    for (const c of [sender, other]) {
      c.send({ type: "subscribe", topics: ["chat:a", "chat:b"] });
      await c.next();
    }
    sender.send({ type: "typing", chatId: "a", threadRootId: null });
    sender.send({ type: "typing", chatId: "b", threadRootId: null });
    expect((await other.next()).chatId).toBe("a");
    expect((await other.next()).chatId).toBe("b");
  });
});

describe("heartbeat", () => {
  it("terminates a connection that does not answer pings, and keeps one that does", async () => {
    await closeEvents();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await boot({ heartbeatMs: 40 });

    const silent = await connect(await user(1), { autoPong: false });
    const responsive = await connect(await user(2));
    expect((await silent.closed).code).not.toBe(1000);

    await sleep(150);
    responsive.send({ type: "ping" });
    expect(await responsive.next()).toEqual({ type: "pong" });
  });
});

describe("bad frames", () => {
  it("answers invalid JSON with an error frame", async () => {
    const c = await connect(await user(1));
    c.send("{not json");
    expect(await c.next()).toEqual({ type: "error", message: "Frame is not valid JSON" });
  });

  it("answers an unknown frame type or an empty subscribe with an error frame", async () => {
    const c = await connect(await user(1));
    c.send({ type: "explode" });
    expect((await c.next()).type).toBe("error");
    c.send({ type: "subscribe", topics: [] });
    expect((await c.next()).type).toBe("error");
    c.send({ type: "ping" });
    expect((await c.next()).type).toBe("pong");
  });
});

describe("shutdown", () => {
  it("closes open connections when closed", async () => {
    const c = await connect(await user(1));
    await sync(c);
    await closeEvents();
    expect((await c.closed).code).toBeGreaterThanOrEqual(1000);
  });
});

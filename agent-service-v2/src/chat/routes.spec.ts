import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import { chatTopic, ErrorBodySchema, workflowTopic, type Message, type ServerFrame } from "@texera-v2/protocol";
import type { HubClient } from "../events/hub";
import { TexeraError } from "../texera/client";
import { chatRoutes } from "./routes";
import { auth, createTestChat, makeUser, type TestUser } from "./testkit";

const USERS = [
  { uid: 1, name: "alice", email: "alice@example.com" },
  { uid: 2, name: "bob", email: "bob@example.com" },
  { uid: 3, name: "carol", email: "carol@example.com" },
];

/** Workflow 7 is owned by alice and shared with bob; workflow 8 is carol's. */
function setup(opts: { accessTtlMs?: number; accessNow?: () => number } = {}) {
  const t = createTestChat({
    workflows: {
      7: { owner: "alice", shares: [{ email: "bob@example.com", name: "bob", privilege: "WRITE" }] },
      8: { owner: "carol" },
      9: { owner: "alice", readonly: true },
    },
    grants: { 1: [7, 8, 9], 2: [7, 9], 3: [8] },
    users: USERS,
    ...opts,
  });
  const app = new Hono();
  app.route("/", chatRoutes(t.chat));
  const req = (method: string, path: string, who: TestUser | null, body?: unknown) =>
    app.request(path, {
      method,
      headers: {
        ...(who ? auth(who.token) : {}),
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  return { ...t, app, req };
}

async function users() {
  return {
    alice: await makeUser(1, "alice"),
    bob: await makeUser(2, "bob"),
    carol: await makeUser(3, "carol"),
  };
}

/** A hub subscriber that records every frame it receives. */
function collector() {
  const frames: ServerFrame[] = [];
  const client: HubClient = { send: f => void frames.push(f) };
  return { client, frames };
}

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const text = (t: string) => [{ type: "text", text: t }];

async function generalChat(s: ReturnType<typeof setup>, who: TestUser) {
  const res = await s.req("GET", "/api/v2/chats?wid=7", who);
  return ((await res.json()) as { id: string; title: string }[])[0];
}

describe("auth and access", () => {
  it("requires a login token on every chat route", async () => {
    const s = setup();
    const res = await s.req("GET", "/api/v2/chats?wid=7", null);
    expect(res.status).toBe(401);
    expect(ErrorBodySchema.parse(await res.json()).error.code).toBe("unauthorized");
  });

  it("answers 403 when Texera denies the workflow, on list, post and message routes", async () => {
    const s = setup();
    const u = await users();
    const chat = await generalChat(s, u.alice);
    const res = await s.req("GET", "/api/v2/chats?wid=7", u.carol);
    expect(res.status).toBe(403);
    expect(ErrorBodySchema.parse(await res.json()).error.code).toBe("forbidden");
    const post = await s.req("POST", `/api/v2/chats/${chat.id}/messages`, u.carol, {
      clientMessageId: uuid(1),
      parts: text("hi"),
    });
    expect(post.status).toBe(403);
  });

  it("answers 404 for an unknown workflow", async () => {
    const s = setup();
    const u = await users();
    const res = await s.req("GET", "/api/v2/chats?wid=99", u.alice);
    expect(res.status).toBe(404);
  });

  it("answers 502 when Texera fails with a server error", async () => {
    const t = createTestChat({ workflows: { 7: { owner: "alice" } }, grants: { 1: [7] } });
    t.texera.client.getWorkflow = async () => {
      throw new TexeraError(500, "boom");
    };
    const app = new Hono();
    app.route("/", chatRoutes(t.chat));
    const alice = await makeUser(1, "alice");
    const res = await app.request("/api/v2/chats?wid=7", { headers: auth(alice.token) });
    expect(res.status).toBe(502);
    expect(ErrorBodySchema.parse(await res.json()).error.code).toBe("upstream_error");
  });

  it("re-checks access after the cache expires", async () => {
    let now = 0;
    const s = setup({ accessTtlMs: 1000, accessNow: () => now });
    const u = await users();
    expect((await s.req("GET", "/api/v2/chats?wid=7", u.bob)).status).toBe(200);
    now = 500;
    expect((await s.req("GET", "/api/v2/chats?wid=7", u.bob)).status).toBe(200);
    const callsBefore = s.texera.calls.get;
    now = 5000;
    expect((await s.req("GET", "/api/v2/chats?wid=7", u.bob)).status).toBe(200);
    expect(s.texera.calls.get).toBe(callsBefore + 1);
  });
});

describe("chats", () => {
  it("creates general on first use and does not duplicate it", async () => {
    const s = setup();
    const u = await users();
    const first = (await (await s.req("GET", "/api/v2/chats?wid=7", u.alice)).json()) as { title: string }[];
    expect(first.map(c => c.title)).toEqual(["general"]);
    const again = (await (await s.req("GET", "/api/v2/chats?wid=7", u.bob)).json()) as { title: string }[];
    expect(again.map(c => c.title)).toEqual(["general"]);
  });

  it("rejects a missing or invalid wid with 400", async () => {
    const s = setup();
    const u = await users();
    for (const path of ["/api/v2/chats", "/api/v2/chats?wid=0", "/api/v2/chats?wid=abc"]) {
      expect((await s.req("GET", path, u.alice)).status, path).toBe(400);
    }
  });

  it("creates a chat (201), publishes chat.created on the workflow topic, and refuses a duplicate title (409)", async () => {
    const s = setup();
    const u = await users();
    const watcher = collector();
    s.hub.subscribe(workflowTopic(7), watcher.client);
    const res = await s.req("POST", "/api/v2/chats", u.alice, { wid: 7, title: "design" });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ wid: 7, title: "design", archived: false, unreadCount: 0 });
    expect(watcher.frames.map(f => f.type)).toEqual(["chat.created"]);

    const dup = await s.req("POST", "/api/v2/chats", u.alice, { wid: 7, title: "DESIGN" });
    expect(dup.status).toBe(409);
    expect(ErrorBodySchema.parse(await dup.json()).error.code).toBe("conflict");
  });

  it("rejects an invalid body with 400 and issues in details", async () => {
    const s = setup();
    const u = await users();
    const res = await s.req("POST", "/api/v2/chats", u.alice, { wid: 7, title: "#bad" });
    expect(res.status).toBe(400);
    const body = ErrorBodySchema.parse(await res.json());
    expect(body.error.code).toBe("bad_request");
    expect(Array.isArray(body.error.details)).toBe(true);
    expect((await s.req("POST", "/api/v2/chats", u.alice, "not json")).status).toBe(400);
  });

  it("renames and archives a chat, publishing chat.updated", async () => {
    const s = setup();
    const u = await users();
    const chat = await generalChat(s, u.alice);
    const watcher = collector();
    s.hub.subscribe(workflowTopic(7), watcher.client);
    const res = await s.req("PATCH", `/api/v2/chats/${chat.id}`, u.bob, { title: "team", archived: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ title: "team", archived: true });
    expect(watcher.frames).toHaveLength(1);
    expect(watcher.frames[0]).toMatchObject({ type: "chat.updated", chat: { title: "team", archived: true } });
  });

  it("refuses rename and archive (403) for a reader, while the reader can still post", async () => {
    const s = setup();
    const u = await users();
    const readerChat = (await (await s.req("GET", "/api/v2/chats?wid=9", u.bob)).json()) as { id: string }[];
    const chatId = readerChat[0].id;
    expect((await s.req("PATCH", `/api/v2/chats/${chatId}`, u.bob, { title: "renamed" })).status).toBe(403);
    expect((await s.req("PATCH", `/api/v2/chats/${chatId}`, u.bob, { archived: true })).status).toBe(403);
    const post = await s.req("POST", `/api/v2/chats/${chatId}/messages`, u.bob, {
      clientMessageId: uuid(77),
      parts: text("reader message"),
    });
    expect(post.status).toBe(201);
  });

  it("answers 404 for a chat id that does not exist or is not a UUID", async () => {
    const s = setup();
    const u = await users();
    expect((await s.req("PATCH", `/api/v2/chats/${uuid(999)}`, u.alice, { title: "x" })).status).toBe(404);
    expect((await s.req("PATCH", "/api/v2/chats/nope", u.alice, { title: "x" })).status).toBe(404);
  });
});

describe("messages", () => {
  it("posts a root (201), publishes message.created on the chat topic, and returns the same message for a retry (200)", async () => {
    const s = setup();
    const u = await users();
    const chat = await generalChat(s, u.alice);
    const watcher = collector();
    s.hub.subscribe(chatTopic(chat.id), watcher.client);
    const body = { clientMessageId: uuid(1), parts: text("hello") };

    const created = await s.req("POST", `/api/v2/chats/${chat.id}/messages`, u.alice, body);
    expect(created.status).toBe(201);
    const message = (await created.json()) as { id: string; author: unknown; parts: unknown };
    expect(message).toMatchObject({ author: { kind: "user", uid: 1, name: "alice" }, parts: text("hello") });
    expect(watcher.frames.map(f => f.type)).toEqual(["message.created"]);

    const retry = await s.req("POST", `/api/v2/chats/${chat.id}/messages`, u.alice, body);
    expect(retry.status).toBe(200);
    expect(((await retry.json()) as { id: string }).id).toBe(message.id);
    expect(watcher.frames).toHaveLength(1);
  });

  it("rejects a body with no content and a non-UUID clientMessageId with 400", async () => {
    const s = setup();
    const u = await users();
    const chat = await generalChat(s, u.alice);
    const path = `/api/v2/chats/${chat.id}/messages`;
    expect((await s.req("POST", path, u.alice, { clientMessageId: uuid(2), parts: [] })).status).toBe(400);
    expect((await s.req("POST", path, u.alice, { clientMessageId: "x", parts: text("a") })).status).toBe(400);
    expect((await s.req("POST", path, u.alice, { clientMessageId: uuid(3), parts: text("   ") })).status).toBe(400);
  });

  it("posts a reply, pushes the root's new stats, and shows the reply in the thread", async () => {
    const s = setup();
    const u = await users();
    const chat = await generalChat(s, u.alice);
    const path = `/api/v2/chats/${chat.id}/messages`;
    const root = (await (
      await s.req("POST", path, u.alice, { clientMessageId: uuid(1), parts: text("root") })
    ).json()) as {
      id: string;
    };
    const watcher = collector();
    s.hub.subscribe(chatTopic(chat.id), watcher.client);

    const reply = await s.req("POST", path, u.bob, {
      clientMessageId: uuid(2),
      parts: text("answer"),
      threadRootId: root.id,
    });
    expect(reply.status).toBe(201);
    expect(watcher.frames.map(f => f.type)).toEqual(["message.created", "message.updated"]);
    const updated = watcher.frames[1] as { message: unknown };
    expect(updated.message).toMatchObject({ id: root.id, replyCount: 1, replyAuthors: [{ uid: 2, name: "bob" }] });

    const thread = (await (await s.req("GET", `/api/v2/messages/${root.id}/thread`, u.bob)).json()) as {
      root: { replyCount: number };
      replies: { threadRootId: string }[];
    };
    expect(thread.root.replyCount).toBe(1);
    expect(thread.replies.map(r => r.threadRootId)).toEqual([root.id]);
  });

  it("refuses a reply to a reply (400), a reply to a root in another chat (404), and a reply to a deleted root (409)", async () => {
    const s = setup();
    const u = await users();
    const chat = await generalChat(s, u.alice);
    const other = (await (await s.req("POST", "/api/v2/chats", u.alice, { wid: 7, title: "other" })).json()) as {
      id: string;
    };
    const path = `/api/v2/chats/${chat.id}/messages`;
    const root = (await (
      await s.req("POST", path, u.alice, { clientMessageId: uuid(1), parts: text("r") })
    ).json()) as {
      id: string;
    };
    const reply = (await (
      await s.req("POST", path, u.alice, { clientMessageId: uuid(2), parts: text("r2"), threadRootId: root.id })
    ).json()) as { id: string };

    const nested = await s.req("POST", path, u.alice, {
      clientMessageId: uuid(3),
      parts: text("nested"),
      threadRootId: reply.id,
    });
    expect(nested.status).toBe(400);

    const foreign = await s.req("POST", `/api/v2/chats/${other.id}/messages`, u.alice, {
      clientMessageId: uuid(4),
      parts: text("x"),
      threadRootId: root.id,
    });
    expect(foreign.status).toBe(404);

    expect((await s.req("DELETE", `/api/v2/messages/${root.id}`, u.alice)).status).toBe(204);
    const late = await s.req("POST", path, u.alice, {
      clientMessageId: uuid(5),
      parts: text("late"),
      threadRootId: root.id,
    });
    expect(late.status).toBe(409);
  });

  it("posts a comment anchored to an operator and lists it under comments only", async () => {
    const s = setup();
    const u = await users();
    const chat = await generalChat(s, u.alice);
    const path = `/api/v2/chats/${chat.id}/messages`;
    await s.req("POST", path, u.alice, { clientMessageId: uuid(1), parts: text("channel") });
    const comment = (await (
      await s.req("POST", path, u.bob, {
        clientMessageId: uuid(2),
        parts: text("why filter?"),
        anchor: { operatorId: "op-7", label: "Filter" },
      })
    ).json()) as { id: string; anchor: unknown };
    expect(comment.anchor).toEqual({ operatorId: "op-7", label: "Filter" });

    const comments = (await (await s.req("GET", `/api/v2/chats/${chat.id}/comments`, u.bob)).json()) as {
      id: string;
    }[];
    expect(comments.map(c => c.id)).toEqual([comment.id]);
  });

  it("refuses an anchor on a reply (400)", async () => {
    const s = setup();
    const u = await users();
    const chat = await generalChat(s, u.alice);
    const path = `/api/v2/chats/${chat.id}/messages`;
    const root = (await (
      await s.req("POST", path, u.alice, { clientMessageId: uuid(1), parts: text("r") })
    ).json()) as {
      id: string;
    };
    const res = await s.req("POST", path, u.alice, {
      clientMessageId: uuid(2),
      parts: text("x"),
      threadRootId: root.id,
      anchor: { operatorId: "op-1", label: "A" },
    });
    expect(res.status).toBe(400);
  });

  it("lists the channel newest page first with before and limit, oldest first within a page", async () => {
    const s = setup();
    const u = await users();
    const chat = await generalChat(s, u.alice);
    const path = `/api/v2/chats/${chat.id}/messages`;
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) {
      const m = (await (
        await s.req("POST", path, u.alice, { clientMessageId: uuid(10 + i), parts: text(`m${i}`) })
      ).json()) as {
        id: string;
      };
      ids.push(m.id);
    }
    const latest = (await (await s.req("GET", `${path}?limit=2`, u.alice)).json()) as { id: string }[];
    expect(latest.map(m => m.id)).toEqual([ids[3], ids[4]]);
    const older = (await (await s.req("GET", `${path}?limit=2&before=${ids[3]}`, u.alice)).json()) as { id: string }[];
    expect(older.map(m => m.id)).toEqual([ids[1], ids[2]]);
    const defaults = (await (await s.req("GET", path, u.alice)).json()) as unknown[];
    expect(defaults).toHaveLength(5);
  });

  it("rejects bad paging parameters with 400 and a before id from another chat with 404", async () => {
    const s = setup();
    const u = await users();
    const chat = await generalChat(s, u.alice);
    const path = `/api/v2/chats/${chat.id}/messages`;
    for (const q of ["limit=0", "limit=101", "limit=abc", "before=nope"]) {
      expect((await s.req("GET", `${path}?${q}`, u.alice)).status, q).toBe(400);
    }
    const other = (await (await s.req("POST", "/api/v2/chats", u.alice, { wid: 7, title: "other" })).json()) as {
      id: string;
    };
    const foreign = (await (
      await s.req("POST", `/api/v2/chats/${other.id}/messages`, u.alice, { clientMessageId: uuid(1), parts: text("x") })
    ).json()) as { id: string };
    expect((await s.req("GET", `${path}?before=${foreign.id}`, u.alice)).status).toBe(404);
  });

  it("lets only the author edit (403 for others), refuses to edit a deleted message (409), and publishes message.updated", async () => {
    const s = setup();
    const u = await users();
    const chat = await generalChat(s, u.alice);
    const m = (await (
      await s.req("POST", `/api/v2/chats/${chat.id}/messages`, u.alice, { clientMessageId: uuid(1), parts: text("a") })
    ).json()) as { id: string };
    const watcher = collector();
    s.hub.subscribe(chatTopic(chat.id), watcher.client);

    expect((await s.req("PATCH", `/api/v2/messages/${m.id}`, u.bob, { parts: text("b") })).status).toBe(403);
    const ok = await s.req("PATCH", `/api/v2/messages/${m.id}`, u.alice, { parts: text("b") });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ parts: text("b"), editedAt: expect.any(String) });
    expect(watcher.frames.map(f => f.type)).toEqual(["message.updated"]);

    await s.req("DELETE", `/api/v2/messages/${m.id}`, u.alice);
    expect((await s.req("PATCH", `/api/v2/messages/${m.id}`, u.alice, { parts: text("c") })).status).toBe(409);
  });

  it("lets only the author delete (403 for others), clears the parts and publishes message.deleted", async () => {
    const s = setup();
    const u = await users();
    const chat = await generalChat(s, u.alice);
    const m = (await (
      await s.req("POST", `/api/v2/chats/${chat.id}/messages`, u.alice, {
        clientMessageId: uuid(1),
        parts: text("gone"),
      })
    ).json()) as { id: string };
    const watcher = collector();
    s.hub.subscribe(chatTopic(chat.id), watcher.client);

    expect((await s.req("DELETE", `/api/v2/messages/${m.id}`, u.bob)).status).toBe(403);
    expect((await s.req("DELETE", `/api/v2/messages/${m.id}`, u.alice)).status).toBe(204);
    expect(watcher.frames).toEqual([
      { type: "message.deleted", topic: chatTopic(chat.id), chatId: chat.id, messageId: m.id },
    ]);
    const after = (await (await s.req("GET", `/api/v2/chats/${chat.id}/messages`, u.bob)).json()) as {
      id: string;
      parts: unknown[];
      deletedAt: string | null;
    }[];
    expect(after[0]).toMatchObject({ id: m.id, parts: [], deletedAt: expect.any(String) });
    expect((await s.req("DELETE", `/api/v2/messages/${m.id}`, u.alice)).status).toBe(409);
  });

  it("refreshes the root's stats after a reply is deleted", async () => {
    const s = setup();
    const u = await users();
    const chat = await generalChat(s, u.alice);
    const path = `/api/v2/chats/${chat.id}/messages`;
    const root = (await (
      await s.req("POST", path, u.alice, { clientMessageId: uuid(1), parts: text("r") })
    ).json()) as {
      id: string;
    };
    const reply = (await (
      await s.req("POST", path, u.bob, { clientMessageId: uuid(2), parts: text("x"), threadRootId: root.id })
    ).json()) as { id: string };
    const watcher = collector();
    s.hub.subscribe(chatTopic(chat.id), watcher.client);
    await s.req("DELETE", `/api/v2/messages/${reply.id}`, u.bob);
    expect(watcher.frames.map(f => f.type)).toEqual(["message.deleted", "message.updated"]);
    expect(watcher.frames[1]).toMatchObject({ message: { id: root.id, replyCount: 0 } });
  });

  it("toggles a reaction on and off and publishes message.updated each time", async () => {
    const s = setup();
    const u = await users();
    const chat = await generalChat(s, u.alice);
    const m = (await (
      await s.req("POST", `/api/v2/chats/${chat.id}/messages`, u.alice, { clientMessageId: uuid(1), parts: text("a") })
    ).json()) as { id: string };
    const watcher = collector();
    s.hub.subscribe(chatTopic(chat.id), watcher.client);
    const path = `/api/v2/messages/${m.id}/reactions`;

    const on = (await (await s.req("POST", path, u.bob, { emoji: "👍" })).json()) as { reactions: unknown[] };
    expect(on.reactions).toEqual([{ emoji: "👍", uids: [2] }]);
    const off = (await (await s.req("POST", path, u.bob, { emoji: "👍" })).json()) as { reactions: unknown[] };
    expect(off.reactions).toEqual([]);
    expect(watcher.frames.map(f => f.type)).toEqual(["message.updated", "message.updated"]);
    expect((await s.req("POST", path, u.bob, {})).status).toBe(400);
  });

  it("answers 404 for an unknown message and 404 for a message id that is not a UUID", async () => {
    const s = setup();
    const u = await users();
    expect((await s.req("GET", `/api/v2/messages/${uuid(404)}/thread`, u.alice)).status).toBe(404);
    expect((await s.req("GET", "/api/v2/messages/nope/thread", u.alice)).status).toBe(404);
  });
});

describe("read state", () => {
  it("drops the unread count after POST read", async () => {
    const s = setup();
    const u = await users();
    const chat = await generalChat(s, u.alice);
    const path = `/api/v2/chats/${chat.id}/messages`;
    await s.req("POST", path, u.bob, { clientMessageId: uuid(1), parts: text("one") });
    await s.req("POST", path, u.bob, { clientMessageId: uuid(2), parts: text("two") });
    await s.req("POST", path, u.alice, { clientMessageId: uuid(3), parts: text("mine") });

    const before = (await (await s.req("GET", "/api/v2/chats?wid=7", u.alice)).json()) as { unreadCount: number }[];
    expect(before[0].unreadCount).toBe(2);

    expect((await s.req("POST", `/api/v2/chats/${chat.id}/read`, u.alice)).status).toBe(204);
    const after = (await (await s.req("GET", "/api/v2/chats?wid=7", u.alice)).json()) as { unreadCount: number }[];
    expect(after[0].unreadCount).toBe(0);
  });

  it("accepts an explicit read time and rejects a malformed one", async () => {
    const s = setup();
    const u = await users();
    const chat = await generalChat(s, u.alice);
    expect((await s.req("POST", `/api/v2/chats/${chat.id}/read`, u.alice, { at: "2020-01-01T00:00:00Z" })).status).toBe(
      204,
    );
    expect((await s.req("POST", `/api/v2/chats/${chat.id}/read`, u.alice, { at: "yesterday" })).status).toBe(400);
  });
});

describe("members", () => {
  it("lists the owner (OWNER) and the share list, sorted by name, with access from Texera", async () => {
    const s = setup();
    const u = await users();
    const res = await s.req("GET", "/api/v2/workflows/7/members", u.bob);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([
      { uid: 1, name: "alice", email: "alice@example.com", access: "OWNER" },
      { uid: 2, name: "bob", email: "bob@example.com", access: "WRITE" },
    ]);
  });

  it("drops share entries that do not resolve to a Texera user", async () => {
    const t = createTestChat({
      workflows: {
        7: {
          owner: "alice",
          shares: [
            { email: "ghost@example.com", name: "ghost", privilege: "READ" },
            { email: "carol@example.com", name: "carol", privilege: "READ" },
          ],
        },
      },
      grants: { 1: [7] },
      users: USERS,
    });
    const app = new Hono();
    app.route("/", chatRoutes(t.chat));
    const alice = await makeUser(1, "alice");
    const res = await app.request("/api/v2/workflows/7/members", { headers: auth(alice.token) });
    expect(((await res.json()) as { name: string }[]).map(m => m.name)).toEqual(["alice", "carol"]);
  });

  it("refuses members for a workflow the caller cannot open (403)", async () => {
    const s = setup();
    const u = await users();
    expect((await s.req("GET", "/api/v2/workflows/7/members", u.carol)).status).toBe(403);
    expect((await s.req("GET", "/api/v2/workflows/0/members", u.alice)).status).toBe(400);
  });
});

describe("agent turns over HTTP", () => {
  function agentSetup() {
    const turns = new Map<string, { wid: number; finished: boolean }>();
    const mentions: { trigger: Message; wid: number }[] = [];
    const t = createTestChat({
      workflows: { 7: { owner: "alice" }, 8: { owner: "carol" } },
      grants: { 1: [7], 3: [8] },
      agent: {
        onMention: ({ trigger, wid }) => void mentions.push({ trigger, wid }),
        turnWid: async turnId => turns.get(turnId)?.wid ?? null,
        cancel: async turnId => {
          const turn = turns.get(turnId);
          if (!turn) return "unknown";
          if (turn.finished) return "finished";
          turn.finished = true;
          return "cancelled";
        },
      },
    });
    const app = new Hono();
    app.route("/", chatRoutes(t.chat));
    const req = (method: string, path: string, who: TestUser | null, body?: unknown) =>
      app.request(path, {
        method,
        headers: {
          ...(who ? auth(who.token) : {}),
          ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    return { t, app, req, turns, mentions };
  }

  const MENTION = { type: "mention", target: { kind: "agent", handle: "texera", name: "Texera" } };

  it("POST /api/v2/turns/:id/cancel answers 202 for a running turn, 409 once it finished, 404 for unknown ids", async () => {
    const s = agentSetup();
    const alice = await makeUser(1, "alice");
    const turnId = uuid(900);
    s.turns.set(turnId, { wid: 7, finished: false });

    const first = await s.req("POST", `/api/v2/turns/${turnId}/cancel`, alice);
    expect(first.status).toBe(202);
    expect(await first.json()).toEqual({ turnId, status: "cancelled" });

    expect((await s.req("POST", `/api/v2/turns/${turnId}/cancel`, alice)).status).toBe(409);
    expect((await s.req("POST", `/api/v2/turns/${uuid(901)}/cancel`, alice)).status).toBe(404);
    expect((await s.req("POST", "/api/v2/turns/not-a-uuid/cancel", alice)).status).toBe(404);
    expect((await s.req("POST", `/api/v2/turns/${turnId}/cancel`, null)).status).toBe(401);
  });

  it("cancelling needs access to the turn's workflow", async () => {
    const s = agentSetup();
    const carol = await makeUser(3, "carol");
    const turnId = uuid(902);
    s.turns.set(turnId, { wid: 7, finished: false });
    expect((await s.req("POST", `/api/v2/turns/${turnId}/cancel`, carol)).status).toBe(403);
    expect(s.turns.get(turnId)?.finished).toBe(false);
  });

  it("only mentions of @texera start a turn, and only for newly stored messages", async () => {
    const s = agentSetup();
    const alice = await makeUser(1, "alice");
    const [chat] = await s.t.service.listChats(alice.user, alice.token, 7);
    const post = (parts: unknown[]) =>
      s.req("POST", `/api/v2/chats/${chat.id}/messages`, alice, { clientMessageId: crypto.randomUUID(), parts });

    expect((await post([{ type: "text", text: "no agent here" }])).status).toBe(201);
    expect(s.mentions).toHaveLength(0);

    const other = { type: "mention", target: { kind: "agent", handle: "someone", name: "Someone" } };
    expect((await post([other])).status).toBe(201);
    expect(s.mentions).toHaveLength(0);

    const id = crypto.randomUUID();
    const body = {
      clientMessageId: id,
      parts: [
        { type: "text", text: "hey " },
        { ...MENTION, target: { ...MENTION.target, handle: "TexeRa" } },
      ],
    };
    expect((await s.req("POST", `/api/v2/chats/${chat.id}/messages`, alice, body)).status).toBe(201);
    expect((await s.req("POST", `/api/v2/chats/${chat.id}/messages`, alice, body)).status).toBe(200);
    expect(s.mentions).toHaveLength(1);
    expect(s.mentions[0].wid).toBe(7);
    expect(s.mentions[0].trigger.author).toEqual({ kind: "user", uid: 1, name: "alice" });
  });

  it("users cannot edit or delete agent messages", async () => {
    const s = agentSetup();
    const alice = await makeUser(1, "alice");
    const [chat] = await s.t.service.listChats(alice.user, alice.token, 7);
    const reply = await s.t.service.agent.createReply({
      chatId: chat.id,
      threadRootId: null,
      parts: [{ type: "text", text: "I am the agent" }],
      agentMeta: { turnId: uuid(903), status: "done", steps: [] },
    });
    expect(reply.author).toEqual({ kind: "agent", handle: "texera", name: "Texera" });
    expect(reply.agent?.status).toBe("done");

    const edit = await s.req("PATCH", `/api/v2/messages/${reply.id}`, alice, {
      parts: [{ type: "text", text: "mine now" }],
    });
    expect(edit.status).toBe(403);
    expect((await s.req("DELETE", `/api/v2/messages/${reply.id}`, alice)).status).toBe(403);
  });
});

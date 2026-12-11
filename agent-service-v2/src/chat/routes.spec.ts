import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import {
  chatTopic,
  ErrorBodySchema,
  workflowTopic,
  type Message,
  type Part,
  type ServerFrame,
} from "@texera-v2/protocol";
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
const text = (t: string): Part[] => [{ type: "text", text: t }];

/** The group chat "general" of workflow 7 (the caller's private chat is listed too, so it is picked out). */
async function generalChat(s: Pick<ReturnType<typeof setup>, "req">, who: TestUser) {
  const res = await s.req("GET", "/api/v2/chats?wid=7", who);
  const chats = (await res.json()) as { id: string; title: string; visibility: string }[];
  return chats.find(c => c.visibility === "group")!;
}

async function generalChatId(s: Pick<ReturnType<typeof setup>, "req">, who: TestUser) {
  return (await generalChat(s, who)).id;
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
    const turns = new Map<string, { wid: number; chatId: string; finished: boolean }>();
    const mentions: { trigger: Message; wid: number; privateOwner: { uid: number; name: string } | null }[] = [];
    const t = createTestChat({
      workflows: { 7: { owner: "alice" }, 8: { owner: "carol" } },
      grants: { 1: [7], 3: [8] },
      agent: {
        onMention: ({ trigger, wid, privateOwner }) => void mentions.push({ trigger, wid, privateOwner }),
        turnChat: async turnId => {
          const turn = turns.get(turnId);
          return turn ? { wid: turn.wid, chatId: turn.chatId } : null;
        },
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
    const chatId = await generalChatId(s, alice);
    s.turns.set(turnId, { wid: 7, chatId, finished: false });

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
    const alice = await makeUser(1, "alice");
    const carol = await makeUser(3, "carol");
    const turnId = uuid(902);
    s.turns.set(turnId, { wid: 7, chatId: await generalChatId(s, alice), finished: false });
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
    expect(s.mentions[0].privateOwner).toBeNull();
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

describe("private chats", () => {
  /** Opens (or re-opens) the caller's private chat on workflow 7. */
  async function openPrivate(s: ReturnType<typeof setup>, who: TestUser, body: { new?: boolean } = {}) {
    const res = await s.req("POST", "/api/v2/chats/private", who, { wid: 7, ...body });
    expect(res.status).toBe(200);
    return (await res.json()) as {
      id: string;
      title: string;
      visibility: string;
      ownerUid: number | null;
      autoTitle: boolean;
      archived: boolean;
    };
  }

  /** Posts a plain user message into a chat as `who`; returns the message id. */
  async function say(s: ReturnType<typeof setup>, who: TestUser, chatId: string, body = "hello") {
    const res = await s.req("POST", `/api/v2/chats/${chatId}/messages`, who, {
      clientMessageId: crypto.randomUUID(),
      parts: text(body),
    });
    expect(res.status).toBe(201);
    return ((await res.json()) as { id: string }).id;
  }

  /** An agent reply in a chat, written by the agent runtime port. */
  async function agentReply(
    s: ReturnType<typeof setup>,
    chatId: string,
    opts: { status?: "done" | "streaming"; parts?: Part[]; proposalId?: string; runId?: string } = {},
  ) {
    return s.service.agent.createReply({
      chatId,
      threadRootId: null,
      parts: opts.parts ?? text("Here is the answer"),
      agentMeta: {
        turnId: crypto.randomUUID(),
        status: opts.status ?? "done",
        steps: [],
        ...(opts.proposalId ? { proposalId: opts.proposalId } : {}),
        ...(opts.runId ? { runId: opts.runId } : {}),
      },
    });
  }

  it("opens the caller's private chat, titled New chat with autoTitle set and the owner set", async () => {
    const s = setup();
    const u = await users();
    const first = await openPrivate(s, u.alice);
    expect(first).toMatchObject({ title: "New chat", visibility: "private", ownerUid: 1, autoTitle: true });
    expect((await openPrivate(s, u.alice)).id).toBe(first.id);
  });

  it("gives concurrent default opens (double click, two tabs) one private chat", async () => {
    const s = setup();
    const u = await users();
    const opened = await Promise.all([1, 2, 3, 4].map(() => openPrivate(s, u.alice)));
    expect(new Set(opened.map(c => c.id)).size).toBe(1);
    const list = (await (await s.req("GET", "/api/v2/chats?wid=7", u.alice)).json()) as { visibility: string }[];
    expect(list.filter(c => c.visibility === "private")).toHaveLength(1);
  });

  it("returns the most recently active private chat by default, and creates one when all are archived", async () => {
    const s = setup();
    const u = await users();
    const first = await openPrivate(s, u.alice);
    const second = await openPrivate(s, u.alice, { new: true });
    expect(second.id).not.toBe(first.id);
    // Activity in the first chat makes it the default again.
    await say(s, u.alice, first.id);
    expect((await openPrivate(s, u.alice)).id).toBe(first.id);

    await s.req("PATCH", `/api/v2/chats/${first.id}`, u.alice, { archived: true });
    await s.req("PATCH", `/api/v2/chats/${second.id}`, u.alice, { archived: true });
    const fresh = await openPrivate(s, u.alice);
    expect(fresh.id).not.toBe(first.id);
    expect(fresh.id).not.toBe(second.id);
    expect(fresh.archived).toBe(false);
  });

  it("starts another private chat with new: true, leaving the others in place", async () => {
    const s = setup();
    const u = await users();
    const mine = await openPrivate(s, u.alice);
    const created = await openPrivate(s, u.alice, { new: true });
    expect(created).toMatchObject({ title: "New chat", visibility: "private", ownerUid: 1, autoTitle: true });
    const list = (await (await s.req("GET", "/api/v2/chats?wid=7", u.alice)).json()) as {
      id: string;
      visibility: string;
    }[];
    // "general" is created on this first list; the private chats keep their creation order.
    expect(list.filter(c => c.visibility === "private").map(c => c.id)).toEqual([mine.id, created.id]);
  });

  it("lists archived private chats of the owner with the archived flag set", async () => {
    const s = setup();
    const u = await users();
    const chat = await openPrivate(s, u.alice);
    await s.req("PATCH", `/api/v2/chats/${chat.id}`, u.alice, { archived: true });
    const list = (await (await s.req("GET", "/api/v2/chats?wid=7", u.alice)).json()) as {
      id: string;
      archived: boolean;
    }[];
    expect(list.find(c => c.id === chat.id)).toMatchObject({ archived: true });
  });

  it("does not announce a private chat on the workflow topic", async () => {
    const s = setup();
    const u = await users();
    const watcher = collector();
    s.hub.subscribe(workflowTopic(7), watcher.client);
    const chat = await openPrivate(s, u.alice);
    await say(s, u.alice, chat.id);
    expect(watcher.frames).toEqual([]);
  });

  it("lists the group chats and only the caller's own private chat", async () => {
    const s = setup();
    const u = await users();
    const general = await generalChat(s, u.alice);
    const mine = await openPrivate(s, u.alice);
    await openPrivate(s, u.bob);

    const alice = (await (await s.req("GET", "/api/v2/chats?wid=7", u.alice)).json()) as { id: string }[];
    expect(alice.map(c => c.id)).toEqual([general.id, mine.id]);
    const bob = (await (await s.req("GET", "/api/v2/chats?wid=7", u.bob)).json()) as { id: string; ownerUid: number }[];
    expect(bob.map(c => c.id)).not.toContain(mine.id);
    expect(bob.every(c => c.id === general.id || c.ownerUid === 2)).toBe(true);
  });

  it("still creates general on first use when the only chat so far is a private one", async () => {
    const s = setup();
    const u = await users();
    const mine = await openPrivate(s, u.alice);
    const list = (await (await s.req("GET", "/api/v2/chats?wid=7", u.alice)).json()) as { title: string; id: string }[];
    // Oldest first: the private chat was created before general.
    expect(list.map(c => c.title)).toEqual(["New chat", "general"]);
    expect(list.find(c => c.title === "New chat")?.id).toBe(mine.id);
  });

  it("does not show a private chat to others and reports visibility and owner on every chat", async () => {
    const s = setup();
    const u = await users();
    const mine = await openPrivate(s, u.alice);
    const bob = (await (await s.req("GET", "/api/v2/chats?wid=7", u.bob)).json()) as { id: string }[];
    expect(bob.find(c => c.id === mine.id)).toBeUndefined();
    const general = await generalChat(s, u.bob);
    expect(general).toMatchObject({ visibility: "group", ownerUid: null });
  });

  it("answers 404 to every other user on every route that takes the chat or its messages", async () => {
    const s = setup();
    const u = await users();
    const chat = await openPrivate(s, u.alice);
    const messageId = await say(s, u.alice, chat.id, "secret");
    const root = await say(s, u.alice, chat.id, "root");
    const path = `/api/v2/chats/${chat.id}`;
    // Bob has access to workflow 7 but is not the owner: 404. Carol has no access to workflow 7 at all: 403.
    for (const [who, status] of [
      [u.bob, 404],
      [u.carol, 403],
    ] as const) {
      expect((await s.req("GET", `${path}/messages`, who)).status).toBe(status);
      expect((await s.req("GET", `${path}/comments`, who)).status).toBe(status);
      expect(
        (await s.req("POST", `${path}/messages`, who, { clientMessageId: uuid(40), parts: text("hi") })).status,
      ).toBe(status);
      expect((await s.req("POST", `${path}/read`, who)).status).toBe(status);
      expect((await s.req("PATCH", path, who, { title: "x" })).status).toBe(status);
      expect((await s.req("PATCH", path, who, { archived: true })).status).toBe(status);
      expect((await s.req("GET", `/api/v2/messages/${messageId}/thread`, who)).status).toBe(status);
      expect((await s.req("PATCH", `/api/v2/messages/${messageId}`, who, { parts: text("x") })).status).toBe(status);
      expect((await s.req("DELETE", `/api/v2/messages/${messageId}`, who)).status).toBe(status);
      expect((await s.req("POST", `/api/v2/messages/${messageId}/reactions`, who, { emoji: ":+1:" })).status).toBe(
        status,
      );
      expect(
        (
          await s.req("POST", `/api/v2/messages/${root}/share`, who, {
            targetChatId: (await generalChat(s, u.alice)).id,
          })
        ).status,
      ).toBe(status);
    }
    // The owner still gets everything.
    expect((await s.req("GET", `${path}/messages`, u.alice)).status).toBe(200);
    expect((await s.req("GET", `/api/v2/messages/${messageId}/thread`, u.alice)).status).toBe(200);
  });

  it("keeps a workflow member who is not the owner out even when they have access to the workflow", async () => {
    const s = setup();
    const u = await users();
    const chat = await openPrivate(s, u.alice);
    // Bob has access to workflow 7 (WRITE share) but is not the owner.
    expect((await s.req("GET", `/api/v2/chats/${chat.id}/messages`, u.bob)).status).toBe(404);
  });

  it("lets the owner rename a private chat, which clears autoTitle, and publishes only on chat:<id>", async () => {
    const s = setup();
    const u = await users();
    const chat = await openPrivate(s, u.alice);
    const onChat = collector();
    const onWorkflow = collector();
    s.hub.subscribe(chatTopic(chat.id), onChat.client);
    s.hub.subscribe(workflowTopic(7), onWorkflow.client);
    const res = await s.req("PATCH", `/api/v2/chats/${chat.id}`, u.alice, { title: "Filter setup" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ title: "Filter setup", autoTitle: false });
    expect(onChat.frames).toEqual([
      expect.objectContaining({
        type: "chat.updated",
        topic: chatTopic(chat.id),
        chat: expect.objectContaining({ title: "Filter setup", autoTitle: false }),
      }),
    ]);
    expect(onWorkflow.frames).toEqual([]);
  });

  it("lets the owner archive and unarchive a private chat", async () => {
    const s = setup();
    const u = await users();
    const chat = await openPrivate(s, u.alice);
    const archived = await s.req("PATCH", `/api/v2/chats/${chat.id}`, u.alice, { archived: true });
    expect(archived.status).toBe(200);
    expect(await archived.json()).toMatchObject({ archived: true });
    const restored = await s.req("PATCH", `/api/v2/chats/${chat.id}`, u.alice, { archived: false });
    expect(await restored.json()).toMatchObject({ archived: false });
  });

  it("lets the owner rename and archive a private chat on a read-only workflow", async () => {
    const s = setup();
    const u = await users();
    const chat = await (async () => {
      const res = await s.req("POST", "/api/v2/chats/private", u.alice, { wid: 9 });
      return (await res.json()) as { id: string };
    })();
    expect((await s.req("PATCH", `/api/v2/chats/${chat.id}`, u.alice, { title: "Read-only ok" })).status).toBe(200);
    expect((await s.req("PATCH", `/api/v2/chats/${chat.id}`, u.alice, { archived: true })).status).toBe(200);
  });

  it("answers 404 to a non-owner's rename and archive of a private chat", async () => {
    const s = setup();
    const u = await users();
    const chat = await openPrivate(s, u.alice);
    expect((await s.req("PATCH", `/api/v2/chats/${chat.id}`, u.bob, { title: "mine" })).status).toBe(404);
    expect((await s.req("PATCH", `/api/v2/chats/${chat.id}`, u.bob, { archived: true })).status).toBe(404);
    expect((await s.req("PATCH", `/api/v2/chats/${chat.id}`, u.carol, { archived: true })).status).toBe(403);
  });

  it("refuses an anchored comment in a private chat (400)", async () => {
    const s = setup();
    const u = await users();
    const chat = await openPrivate(s, u.alice);
    const res = await s.req("POST", `/api/v2/chats/${chat.id}/messages`, u.alice, {
      clientMessageId: uuid(41),
      parts: text("why this operator?"),
      anchor: { operatorId: "op-1", label: "Scan" },
    });
    expect(res.status).toBe(400);
  });

  it("starts an agent turn for every owner message in a private chat, mention or not, with the owner as privateOwner", async () => {
    const seen: { privateOwner: { uid: number; name: string } | null; chatId: string }[] = [];
    const t = createTestChat({
      workflows: { 7: { owner: "alice", shares: [{ email: "bob@example.com", name: "bob", privilege: "WRITE" }] } },
      grants: { 1: [7], 2: [7] },
      agent: {
        onMention: ({ privateOwner, chatId }) => void seen.push({ privateOwner, chatId }),
        turnChat: async () => null,
        cancel: async () => "unknown",
      },
    });
    const app = new Hono();
    app.route("/", chatRoutes(t.chat));
    const alice = await makeUser(1, "alice");
    const post = (who: TestUser, chatId: string, parts: unknown[]) =>
      app.request(`/api/v2/chats/${chatId}/messages`, {
        method: "POST",
        headers: { ...auth(who.token), "Content-Type": "application/json" },
        body: JSON.stringify({ clientMessageId: crypto.randomUUID(), parts }),
      });
    const priv = await app.request("/api/v2/chats/private", {
      method: "POST",
      headers: { ...auth(alice.token), "Content-Type": "application/json" },
      body: JSON.stringify({ wid: 7 }),
    });
    const { id: privateId } = (await priv.json()) as { id: string };
    const general = (await t.service.listChats(alice.user, alice.token, 7)).find(c => c.visibility === "group")!;

    expect((await post(alice, privateId, text("what does the filter do?"))).status).toBe(201);
    expect(seen).toEqual([{ privateOwner: { uid: 1, name: "alice" }, chatId: privateId }]);

    // A group message without a mention does not start a turn; with one it does, with no privateOwner.
    expect((await post(alice, general.id, text("no agent here"))).status).toBe(201);
    expect(seen).toHaveLength(1);
    const mention = { type: "mention", target: { kind: "agent", handle: "texera", name: "Texera" } };
    expect((await post(alice, general.id, [mention])).status).toBe(201);
    expect(seen[1]).toEqual({ privateOwner: null, chatId: general.id });
  });

  it("refuses to post into a private chat of someone else (404), so no turn starts", async () => {
    const s = setup();
    const u = await users();
    const chat = await openPrivate(s, u.alice);
    const res = await s.req("POST", `/api/v2/chats/${chat.id}/messages`, u.bob, {
      clientMessageId: uuid(42),
      parts: text("can I join?"),
    });
    expect(res.status).toBe(404);
  });

  it("lets only the owner stop a turn of the private chat (404 for others)", async () => {
    const turnId = uuid(910);
    // The turn belongs to the private chat once it is opened (the id is known only after the first open).
    let privateChatId = "";
    const t = createTestChat({
      workflows: { 7: { owner: "alice", shares: [{ email: "bob@example.com", name: "bob", privilege: "WRITE" }] } },
      grants: { 1: [7], 2: [7] },
      agent: {
        onMention: () => {},
        turnChat: async id => (id === turnId ? { wid: 7, chatId: privateChatId } : null),
        cancel: async () => "cancelled",
      },
    });
    const app = new Hono();
    app.route("/", chatRoutes(t.chat));
    const alice = await makeUser(1, "alice");
    const bob = await makeUser(2, "bob");
    const opened = await app.request("/api/v2/chats/private", {
      method: "POST",
      headers: { ...auth(alice.token), "Content-Type": "application/json" },
      body: JSON.stringify({ wid: 7 }),
    });
    privateChatId = ((await opened.json()) as { id: string }).id;
    const cancel = (who: TestUser) =>
      app.request(`/api/v2/turns/${turnId}/cancel`, { method: "POST", headers: auth(who.token) });
    expect((await cancel(bob)).status).toBe(404);
    expect((await cancel(alice)).status).toBe(202);
  });

  it("authorizes the chat topic for its owner only, and the workflow topic for every member", async () => {
    const s = setup();
    const u = await users();
    const mine = await openPrivate(s, u.alice);
    expect(await s.service.authorizeTopic(u.alice.user, u.alice.token, chatTopic(mine.id))).toBe(true);
    expect(await s.service.authorizeTopic(u.bob.user, u.bob.token, chatTopic(mine.id))).toBe(false);
    expect(await s.service.authorizeTopic(u.carol.user, u.carol.token, chatTopic(mine.id))).toBe(false);
    expect(await s.service.authorizeTopic(u.bob.user, u.bob.token, workflowTopic(7))).toBe(true);
  });

  it("refuses the chat topic of a group chat to a user with no workflow access", async () => {
    const s = setup();
    const u = await users();
    const general = await generalChat(s, u.alice);
    expect(await s.service.authorizeTopic(u.carol.user, u.carol.token, chatTopic(general.id))).toBe(false);
    expect(await s.service.authorizeTopic(u.bob.user, u.bob.token, chatTopic(general.id))).toBe(true);
  });

  it("mark-read moves the owner's read marker only", async () => {
    const s = setup();
    const u = await users();
    const chat = await openPrivate(s, u.alice);
    await say(s, u.alice, chat.id);
    expect((await s.req("POST", `/api/v2/chats/${chat.id}/read`, u.alice)).status).toBe(204);
  });

  describe("sharing a reply to a group chat", () => {
    async function shareSetup() {
      const s = setup();
      const u = await users();
      const priv = await openPrivate(s, u.alice);
      const general = await generalChat(s, u.alice);
      const share = (who: TestUser, messageId: string, targetChatId: string) =>
        s.req("POST", `/api/v2/messages/${messageId}/share`, who, { targetChatId });
      return { s, u, priv, general, share };
    }

    it("copies a finished reply into the group chat as a system message attributed to the sharer", async () => {
      const { s, u, priv, general, share } = await shareSetup();
      const reply = await agentReply(s, priv.id, {
        parts: [
          { type: "text", text: "The filter keeps rows with a value above 3." },
          { type: "image", attachmentId: "00000000-0000-4000-8000-000000000001" },
        ],
      });
      const watcher = collector();
      s.hub.subscribe(chatTopic(general.id), watcher.client);

      const res = await share(u.alice, reply.id, general.id);
      expect(res.status).toBe(201);
      const shared = (await res.json()) as Message;
      expect(shared).toMatchObject({
        chatId: general.id,
        author: { kind: "system" },
        parts: text("The filter keeps rows with a value above 3."),
        shared: { byUid: 1, byName: "alice", agentName: "Texera" },
        agent: null,
      });
      expect(watcher.frames.map(f => f.type)).toEqual(["message.created"]);

      const channel = (await (await s.req("GET", `/api/v2/chats/${general.id}/messages`, u.bob)).json()) as Message[];
      expect(channel.map(m => m.id)).toContain(shared.id);
    });

    it("keeps the card (proposal or run) of the shared reply so it shows in the group chat", async () => {
      const { s, u, priv, general, share } = await shareSetup();
      const withProposal = await agentReply(s, priv.id, { proposalId: "p-1" });
      const withRun = await agentReply(s, priv.id, { runId: "r-1" });
      const withBoth = await agentReply(s, priv.id, { proposalId: "p-2", runId: "r-2" });
      const a = (await (await share(u.alice, withProposal.id, general.id)).json()) as Message;
      const b = (await (await share(u.alice, withRun.id, general.id)).json()) as Message;
      const c = (await (await share(u.alice, withBoth.id, general.id)).json()) as Message;
      expect(a.agent).toMatchObject({
        turnId: withProposal.agent?.turnId,
        status: "done",
        steps: [],
        proposalId: "p-1",
      });
      expect(a.agent).not.toHaveProperty("runId");
      expect(b.agent).toMatchObject({ runId: "r-1", status: "done", steps: [] });
      expect(b.agent).not.toHaveProperty("proposalId");
      expect(c.agent).toMatchObject({ proposalId: "p-2", runId: "r-2" });
    });

    it("keeps a text stand-in when the reply was only an image", async () => {
      const { s, u, priv, general, share } = await shareSetup();
      const onlyImage = await agentReply(s, priv.id, {
        parts: [{ type: "image", attachmentId: "00000000-0000-4000-8000-000000000002" }],
      });
      const res = await share(u.alice, onlyImage.id, general.id);
      expect(((await res.json()) as Message).parts).toEqual(text("(shared a chart)"));
    });

    it("refuses sharing a reply of a group chat (400)", async () => {
      const { s, u, general, share } = await shareSetup();
      const reply = await agentReply(s, general.id);
      expect((await share(u.alice, reply.id, general.id)).status).toBe(400);
    });

    it("refuses sharing a message that is not an agent reply (400)", async () => {
      const { s, u, priv, general, share } = await shareSetup();
      const mine = await say(s, u.alice, priv.id, "my own words");
      expect((await share(u.alice, mine, general.id)).status).toBe(400);
    });

    it("refuses sharing a reply that is still running (400)", async () => {
      const { s, u, priv, general, share } = await shareSetup();
      const running = await agentReply(s, priv.id, { status: "streaming" });
      expect((await share(u.alice, running.id, general.id)).status).toBe(400);
    });

    it("refuses sharing a deleted reply (400)", async () => {
      const { s, u, priv, general, share } = await shareSetup();
      const reply = await agentReply(s, priv.id);
      await s.repo.softDelete(reply.id, new Date());
      expect((await share(u.alice, reply.id, general.id)).status).toBe(400);
    });

    it("answers 404 when someone else shares the owner's reply, and for an unknown reply", async () => {
      const { s, u, priv, general, share } = await shareSetup();
      const reply = await agentReply(s, priv.id);
      expect((await share(u.bob, reply.id, general.id)).status).toBe(404);
      expect((await share(u.alice, uuid(950), general.id)).status).toBe(404);
      expect((await share(u.alice, "not-a-uuid", general.id)).status).toBe(404);
    });

    it("answers 404 for an unknown target chat", async () => {
      const { s, u, priv, share } = await shareSetup();
      const reply = await agentReply(s, priv.id);
      expect((await share(u.alice, reply.id, uuid(951))).status).toBe(404);
    });

    it("refuses a target that is a private chat (400), even the caller's own", async () => {
      const { s, u, priv, share } = await shareSetup();
      const reply = await agentReply(s, priv.id);
      expect((await share(u.alice, reply.id, priv.id)).status).toBe(400);
    });

    it("refuses a target in another workflow (400)", async () => {
      const { s, u, priv, share } = await shareSetup();
      const reply = await agentReply(s, priv.id);
      // Alice can open workflow 8 too, so this is a real cross-workflow target.
      const other = (await (
        await s.req("POST", "/api/v2/chats", u.alice, { wid: 8, title: "alice-in-carols" })
      ).json()) as { id: string };
      expect((await share(u.alice, reply.id, other.id)).status).toBe(400);
    });

    it("refuses an archived target (400)", async () => {
      const { s, u, priv, general, share } = await shareSetup();
      const reply = await agentReply(s, priv.id);
      await s.req("PATCH", `/api/v2/chats/${general.id}`, u.alice, { archived: true });
      expect((await share(u.alice, reply.id, general.id)).status).toBe(400);
    });
  });
});

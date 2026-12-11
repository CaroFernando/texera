import { makeMessage, makeChat } from "@/features/chat-data/test-fixtures";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSession } from "../session";
import { jsonResponse, makeToken } from "../test-utils";
import { ApiError } from "./client";
import {
  cancelTurn,
  createChat,
  deleteMessage,
  editMessage,
  getThread,
  listChannelMessages,
  listChats,
  listComments,
  listMembers,
  markChatRead,
  openPrivateChat,
  postMessage,
  shareMessage,
  toggleReaction,
  updateChat,
} from "./chat";

type FetchCall = [string, RequestInit];

function stubFetch(response: Response) {
  const fn = vi.fn(async () => response.clone());
  vi.stubGlobal("fetch", fn);
  return fn;
}

function lastCall(fn: ReturnType<typeof stubFetch>): FetchCall {
  return fn.mock.calls[0] as unknown as FetchCall;
}

describe("chat REST client", () => {
  beforeEach(() => {
    useSession.getState().signOut();
  });

  it("sends the bearer token when signed in", async () => {
    const token = makeToken({ userId: 2, sub: "bob", exp: Math.floor(Date.now() / 1000) + 600 });
    useSession.getState().signIn(token);
    const fetchMock = stubFetch(jsonResponse([]));
    await listChats(7);
    const [, init] = lastCall(fetchMock);
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${token}`);
  });

  it("lists chats of a workflow", async () => {
    const fetchMock = stubFetch(jsonResponse([makeChat({ id: "c1" })]));
    const chats = await listChats(7);
    expect(lastCall(fetchMock)[0]).toBe("/api/v2/chats?wid=7");
    expect(chats.map(c => c.id)).toEqual(["c1"]);
  });

  it("creates a chat with POST and returns it", async () => {
    const fetchMock = stubFetch(jsonResponse(makeChat({ id: "c2", title: "design" }), 201));
    const chat = await createChat(7, "design");
    const [path, init] = lastCall(fetchMock);
    expect(path).toBe("/api/v2/chats");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ wid: 7, title: "design" });
    expect(chat.title).toBe("design");
  });

  it("patches a chat", async () => {
    const fetchMock = stubFetch(jsonResponse(makeChat({ id: "c1", archived: true })));
    await updateChat("c1", { archived: true });
    const [path, init] = lastCall(fetchMock);
    expect(path).toBe("/api/v2/chats/c1");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body as string)).toEqual({ archived: true });
  });

  it("requests a channel page with before and limit", async () => {
    const fetchMock = stubFetch(jsonResponse([makeMessage({ id: "m1" })]));
    await listChannelMessages("c1", { before: "m9", limit: 50 });
    expect(lastCall(fetchMock)[0]).toBe("/api/v2/chats/c1/messages?before=m9&limit=50");
  });

  it("omits query parameters that are not given", async () => {
    const fetchMock = stubFetch(jsonResponse([]));
    await listChannelMessages("c1");
    expect(lastCall(fetchMock)[0]).toBe("/api/v2/chats/c1/messages");
  });

  it("encodes chat ids in paths", async () => {
    const fetchMock = stubFetch(jsonResponse([]));
    await listComments("a/b");
    expect(lastCall(fetchMock)[0]).toBe("/api/v2/chats/a%2Fb/comments");
  });

  it("posts a message with its clientMessageId and returns the server copy", async () => {
    const server = makeMessage({ id: "m1", clientMessageId: "11111111-1111-4111-8111-111111111111" });
    const fetchMock = stubFetch(jsonResponse(server, 201));
    const result = await postMessage("c1", {
      clientMessageId: "11111111-1111-4111-8111-111111111111",
      parts: [{ type: "text", text: "hi" }],
      threadRootId: null,
    });
    const [path, init] = lastCall(fetchMock);
    expect(path).toBe("/api/v2/chats/c1/messages");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toMatchObject({ clientMessageId: "11111111-1111-4111-8111-111111111111" });
    expect(result.id).toBe("m1");
  });

  it("marks a chat read, with or without a timestamp", async () => {
    const fetchMock = stubFetch(new Response(null, { status: 204 }));
    await markChatRead("c1");
    expect(lastCall(fetchMock)[0]).toBe("/api/v2/chats/c1/read");
    expect(JSON.parse(lastCall(fetchMock)[1].body as string)).toEqual({});

    const second = stubFetch(new Response(null, { status: 204 }));
    await markChatRead("c1", "2026-01-02T00:00:00.000Z");
    expect(JSON.parse(lastCall(second)[1].body as string)).toEqual({ at: "2026-01-02T00:00:00.000Z" });
  });

  it("loads a thread", async () => {
    const fetchMock = stubFetch(jsonResponse({ root: makeMessage({ id: "r1" }), replies: [] }));
    const thread = await getThread("r1");
    expect(lastCall(fetchMock)[0]).toBe("/api/v2/messages/r1/thread");
    expect(thread.root.id).toBe("r1");
  });

  it("edits, deletes and reacts to a message", async () => {
    const edit = stubFetch(jsonResponse(makeMessage({ id: "m1" })));
    await editMessage("m1", [{ type: "text", text: "new" }]);
    expect(lastCall(edit)[0]).toBe("/api/v2/messages/m1");
    expect(lastCall(edit)[1].method).toBe("PATCH");
    expect(JSON.parse(lastCall(edit)[1].body as string)).toEqual({ parts: [{ type: "text", text: "new" }] });

    const del = stubFetch(new Response(null, { status: 204 }));
    await deleteMessage("m1");
    expect(lastCall(del)[1].method).toBe("DELETE");

    const react = stubFetch(jsonResponse(makeMessage({ id: "m1" })));
    await toggleReaction("m1", "👍");
    expect(lastCall(react)[0]).toBe("/api/v2/messages/m1/reactions");
    expect(JSON.parse(lastCall(react)[1].body as string)).toEqual({ emoji: "👍" });
  });

  it("lists workflow members", async () => {
    const fetchMock = stubFetch(jsonResponse([{ uid: 2, name: "bob", email: "bob@example.com", access: "READ" }]));
    const members = await listMembers(7);
    expect(lastCall(fetchMock)[0]).toBe("/api/v2/workflows/7/members");
    expect(members[0]?.access).toBe("READ");
  });

  it("rejects a malformed chat list with invalid_response", async () => {
    stubFetch(jsonResponse([{ id: "c1" }]));
    await expect(listChats(7)).rejects.toMatchObject({ name: "ApiError", code: "invalid_response" });
    await expect(listChats(7)).rejects.toBeInstanceOf(ApiError);
  });

  it("rejects a malformed message with invalid_response", async () => {
    stubFetch(jsonResponse({ id: "m1" }, 201));
    await expect(
      postMessage("c1", {
        clientMessageId: "11111111-1111-4111-8111-111111111111",
        parts: [{ type: "text", text: "x" }],
      }),
    ).rejects.toMatchObject({
      code: "invalid_response",
    });
  });
});

describe("cancelTurn", () => {
  beforeEach(() => {
    useSession.getState().signOut();
  });

  it("POSTs to the turn's cancel path and resolves on 202", async () => {
    const fetchMock = stubFetch(new Response(null, { status: 202 }));
    await expect(cancelTurn("t1")).resolves.toBeUndefined();
    const [path, init] = lastCall(fetchMock);
    expect(path).toBe("/api/v2/turns/t1/cancel");
    expect(init.method).toBe("POST");
  });

  it("rejects with status 404 for an unknown turn", async () => {
    stubFetch(jsonResponse({ error: { code: "not_found", message: "Unknown turn" } }, 404));
    await expect(cancelTurn("nope")).rejects.toMatchObject({ status: 404, message: "Unknown turn" });
  });

  it("rejects with status 409 when the turn already finished", async () => {
    stubFetch(jsonResponse({ error: { code: "conflict", message: "Turn already finished" } }, 409));
    await expect(cancelTurn("t1")).rejects.toMatchObject({ status: 409, message: "Turn already finished" });
  });

  it("accepts an agent message with its meta", async () => {
    stubFetch(
      jsonResponse(
        makeMessage({
          id: "a1",
          author: { kind: "agent", handle: "texera", name: "Texera" },
          agent: {
            turnId: "t1",
            status: "streaming",
            steps: [{ id: "s1", kind: "tool", label: "Read", state: "running" }],
          },
        }),
      ),
    );
    const message = await postMessage("c1", {
      clientMessageId: "11111111-1111-4111-8111-111111111111",
      parts: [{ type: "text", text: "x" }],
    });
    expect(message.agent?.status).toBe("streaming");
  });
});

describe("private chats and sharing", () => {
  beforeEach(() => {
    useSession.getState().signOut();
  });

  it("POSTs the workflow to the private-chat route and parses the chat", async () => {
    const fetchMock = stubFetch(
      jsonResponse(makeChat({ id: "p1", visibility: "private", ownerUid: 2, title: "You + Texera" })),
    );
    const chat = await openPrivateChat(7);
    const [path, init] = lastCall(fetchMock);
    expect(path).toBe("/api/v2/chats/private");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ wid: 7 });
    expect(chat).toMatchObject({ id: "p1", visibility: "private", ownerUid: 2 });
  });

  it("sends new: true only when a brand-new private chat is asked for", async () => {
    const fetchMock = stubFetch(jsonResponse(makeChat({ id: "p2", visibility: "private", ownerUid: 2 })));
    await openPrivateChat(7, { new: true });
    expect(JSON.parse((fetchMock.mock.calls[0] as unknown as FetchCall)[1].body as string)).toEqual({
      wid: 7,
      new: true,
    });
    await openPrivateChat(7, { new: false });
    expect(JSON.parse((fetchMock.mock.calls[1] as unknown as FetchCall)[1].body as string)).toEqual({ wid: 7 });
  });

  it("PATCHes a title or archived flag onto the private chat", async () => {
    const fetchMock = stubFetch(
      jsonResponse(makeChat({ id: "p1", visibility: "private", ownerUid: 2, archived: true })),
    );
    const chat = await updateChat("p1", { archived: true });
    const [path, init] = lastCall(fetchMock);
    expect(path).toBe("/api/v2/chats/p1");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body as string)).toEqual({ archived: true });
    expect(chat.archived).toBe(true);
  });

  it("parses an old chat payload without visibility as a group chat", async () => {
    const { visibility: _v, ownerUid: _o, ...legacy } = makeChat({ id: "c1" });
    stubFetch(jsonResponse(legacy));
    const chat = await openPrivateChat(7);
    expect(chat.visibility).toBe("group");
    expect(chat.ownerUid).toBeNull();
  });

  it("rejects a private chat response that is not a chat", async () => {
    stubFetch(jsonResponse({ id: "p1" }));
    await expect(openPrivateChat(7)).rejects.toMatchObject({ code: "invalid_response" });
  });

  it("surfaces the error of a private chat request", async () => {
    stubFetch(jsonResponse({ error: { code: "not_found", message: "Workflow not found" } }, 404));
    await expect(openPrivateChat(7)).rejects.toMatchObject({ status: 404, message: "Workflow not found" });
  });

  it("POSTs the target chat to the share route and parses the system message", async () => {
    const shared = makeMessage({
      id: "m9",
      author: { kind: "system" },
      shared: { byUid: 2, byName: "bob", agentName: "Texera" },
    });
    const fetchMock = stubFetch(jsonResponse(shared, 201));
    const message = await shareMessage("a1", "c9");
    const [path, init] = lastCall(fetchMock);
    expect(path).toBe("/api/v2/messages/a1/share");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ targetChatId: "c9" });
    expect(message.shared).toEqual({ byUid: 2, byName: "bob", agentName: "Texera" });
  });

  it("parses a message without the shared field as not shared", async () => {
    const { shared: _s, ...legacy } = makeMessage({ id: "m1" });
    stubFetch(jsonResponse(legacy, 201));
    const message = await shareMessage("a1", "c9");
    expect(message.shared).toBeUndefined();
  });

  it("surfaces a 400 for a reply that cannot be shared", async () => {
    stubFetch(jsonResponse({ error: { code: "bad_request", message: "Only finished replies can be shared" } }, 400));
    await expect(shareMessage("a1", "c9")).rejects.toMatchObject({
      status: 400,
      message: "Only finished replies can be shared",
    });
  });
});

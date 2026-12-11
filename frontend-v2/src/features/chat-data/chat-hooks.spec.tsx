import { QueryClient, QueryClientProvider, type InfiniteData } from "@tanstack/react-query";
import type { Message } from "@texera-v2/protocol";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { queryKeys } from "@/lib/query";
import { useSession } from "@/lib/session";
import { jsonResponse, makeToken } from "@/lib/test-utils";
import { applyFrame } from "./cache";
import {
  activeAgentMessages,
  groupChats,
  privateChatOf,
  privateChatsOf,
  useCancelTurn,
  useChannel,
  useChats,
  useOpenPrivateChat,
  useSendMessage,
  useShareMessage,
  useToggleReaction,
  useUpdateChat,
} from "./chat-hooks";
import { makeChat, makeMessage } from "./test-fixtures";

const ME = 1;

function signInAs(uid: number) {
  useSession.getState().signIn(
    makeToken({
      userId: uid,
      sub: "me",
      email: "me@example.com",
      role: "REGULAR",
      exp: Math.floor(Date.now() / 1000) + 3600,
    }),
  );
}

function makeClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
}

function wrapperFor(client: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

function channelIds(client: QueryClient, chatId = "c1"): string[] {
  const data = client.getQueryData<InfiniteData<Message[], string | undefined>>(queryKeys.channel(chatId));
  return data ? data.pages.flat().map(m => m.id) : [];
}

function range(prefix: string, from: number, to: number): Message[] {
  const out: Message[] = [];
  for (let i = from; i <= to; i++) out.push(makeMessage({ id: `${prefix}${i}` }));
  return out;
}

beforeEach(() => {
  signInAs(ME);
});

describe("useChannel", () => {
  it("loads the newest page, then fetches older pages by the oldest id", async () => {
    const newest = range("m", 51, 100); // a full page of 50, oldest first
    const older = range("m", 48, 50);
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("before=m51")) return jsonResponse(older);
      return jsonResponse(newest);
    });
    vi.stubGlobal("fetch", fetchMock);
    const client = makeClient();

    const { result } = renderHook(() => useChannel("c1"), { wrapper: wrapperFor(client) });

    await waitFor(() => expect(result.current.messages).toHaveLength(50));
    expect(result.current.messages[0]?.id).toBe("m51");
    expect(result.current.messages.at(-1)?.id).toBe("m100");
    expect(result.current.hasOlder).toBe(true);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/v2/chats/c1/messages?limit=50");

    await act(async () => {
      await result.current.fetchOlder();
    });

    expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/v2/chats/c1/messages?before=m51&limit=50");
    await waitFor(() => expect(result.current.messages).toHaveLength(53));
    expect(result.current.messages.map(m => m.id)).toEqual([...older, ...newest].map(m => m.id));
    expect(result.current.hasOlder).toBe(false);
  });

  it("does not fetch when there is nothing older", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(range("m", 1, 3)));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useChannel("c1"), { wrapper: wrapperFor(makeClient()) });
    await waitFor(() => expect(result.current.messages).toHaveLength(3));
    expect(result.current.hasOlder).toBe(false);
    await act(async () => {
      await result.current.fetchOlder();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not fetch while chatId is null", () => {
    const fetchMock = vi.fn(async () => jsonResponse([]));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useChannel(null), { wrapper: wrapperFor(makeClient()) });
    expect(result.current.messages).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("useSendMessage", () => {
  it("shows the message at once, then replaces the temporary copy with the server copy", async () => {
    const client = makeClient();
    client.setQueryData(queryKeys.channel("c1"), { pages: [[makeMessage({ id: "m1" })]], pageParams: [undefined] });

    let resolvePost: ((res: Response) => void) | undefined;
    const sentBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise<Response>(resolve => {
            sentBodies.push(JSON.parse(init.body as string) as Record<string, unknown>);
            resolvePost = resolve;
          }),
      ),
    );

    const { result } = renderHook(() => useSendMessage("c1"), { wrapper: wrapperFor(client) });

    act(() => {
      result.current.mutate({ parts: [{ type: "text", text: "hello" }] });
    });

    await waitFor(() => expect(sentBodies).toHaveLength(1));
    expect(channelIds(client)).toEqual(["m1", `temp:${sentBodies[0]!.clientMessageId as string}`]);
    const temp = client.getQueryData<InfiniteData<Message[], string | undefined>>(queryKeys.channel("c1"))!
      .pages[0]![1]!;
    expect(temp.author).toEqual({ kind: "user", uid: ME, name: "me" });

    const clientMessageId = sentBodies[0]!.clientMessageId as string;
    await act(async () => {
      resolvePost!(
        jsonResponse(makeMessage({ id: "m2", clientMessageId, parts: [{ type: "text", text: "hello" }] }), 201),
      );
    });

    expect(channelIds(client)).toEqual(["m1", "m2"]);
  });

  it("removes the temporary copy when the post fails, and rethrows", async () => {
    const client = makeClient();
    client.setQueryData(queryKeys.channel("c1"), { pages: [[makeMessage({ id: "m1" })]], pageParams: [undefined] });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ error: { code: "boom", message: "Server down" } }, 500)),
    );

    const { result } = renderHook(() => useSendMessage("c1"), { wrapper: wrapperFor(client) });

    await act(async () => {
      await expect(result.current.mutateAsync({ parts: [{ type: "text", text: "x" }] })).rejects.toMatchObject({
        message: "Server down",
      });
    });

    expect(channelIds(client)).toEqual(["m1"]);
  });

  it("routes a thread reply to the thread cache only", async () => {
    const client = makeClient();
    const root = makeMessage({ id: "r1" });
    client.setQueryData(queryKeys.channel("c1"), { pages: [[root]], pageParams: [undefined] });
    client.setQueryData(queryKeys.thread("r1"), { root, replies: [] });
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => {})),
    );

    const { result } = renderHook(() => useSendMessage("c1"), { wrapper: wrapperFor(client) });
    act(() => {
      result.current.mutate({ parts: [{ type: "text", text: "re" }], threadRootId: "r1" });
    });

    expect(channelIds(client)).toEqual(["r1"]);
    expect(client.getQueryData<{ replies: Message[] }>(queryKeys.thread("r1"))!.replies).toHaveLength(1);
  });
});

describe("useToggleReaction", () => {
  it("shows the reaction at once and rolls back when the request fails", async () => {
    const client = makeClient();
    client.setQueryData(queryKeys.channel("c1"), { pages: [[makeMessage({ id: "m1" })]], pageParams: [undefined] });

    let rejectRequest: ((reason: Error) => void) | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((_resolve, reject) => {
            rejectRequest = reject;
          }),
      ),
    );

    const { result } = renderHook(() => useToggleReaction(), { wrapper: wrapperFor(client) });

    let pending: Promise<unknown> | undefined;
    act(() => {
      pending = result.current.mutateAsync({ id: "m1", emoji: "👍" });
    });
    await waitFor(() => {
      const m = client.getQueryData<InfiniteData<Message[], string | undefined>>(queryKeys.channel("c1"))!
        .pages[0]![0]!;
      expect(m.reactions).toEqual([{ emoji: "👍", uids: [ME] }]);
    });

    await act(async () => {
      rejectRequest!(new Error("network"));
      await expect(pending).rejects.toMatchObject({ code: "network_error" });
    });

    const rolledBack = client.getQueryData<InfiniteData<Message[], string | undefined>>(queryKeys.channel("c1"))!
      .pages[0]![0]!;
    expect(rolledBack.reactions).toEqual([]);
  });

  it("replaces the optimistic message with the server copy on success", async () => {
    const client = makeClient();
    client.setQueryData(queryKeys.channel("c1"), { pages: [[makeMessage({ id: "m1" })]], pageParams: [undefined] });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(makeMessage({ id: "m1", reactions: [{ emoji: "👍", uids: [2, ME] }] }))),
    );

    const { result } = renderHook(() => useToggleReaction(), { wrapper: wrapperFor(client) });
    await act(async () => {
      await result.current.mutateAsync({ id: "m1", emoji: "👍" });
    });

    const m = client.getQueryData<InfiniteData<Message[], string | undefined>>(queryKeys.channel("c1"))!.pages[0]![0]!;
    expect(m.reactions).toEqual([{ emoji: "👍", uids: [2, ME] }]);
  });
});

describe("useToggleReaction rollback", () => {
  it("restores only the toggled message when the request fails, keeping a concurrent update to another message", async () => {
    const client = makeClient();
    client.setQueryData(queryKeys.channel("c1"), {
      pages: [[makeMessage({ id: "m1" }), makeMessage({ id: "m2" })]],
      pageParams: [undefined],
    });

    let rejectRequest: ((reason: Error) => void) | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((_resolve, reject) => {
            rejectRequest = reject;
          }),
      ),
    );

    const { result } = renderHook(() => useToggleReaction(), { wrapper: wrapperFor(client) });
    let pending: Promise<unknown> | undefined;
    act(() => {
      pending = result.current.mutateAsync({ id: "m1", emoji: "👍" });
    });
    await waitFor(() => expect(channelMessagesOf(client).find(m => m.id === "m1")!.reactions).toHaveLength(1));

    // A live update to another message arrives while the toggle is in flight.
    act(() =>
      applyFrame(client, {
        type: "message.updated",
        topic: "chat:c1",
        message: makeMessage({ id: "m2", parts: [{ type: "text", text: "edited live" }] }),
      }),
    );

    await act(async () => {
      rejectRequest!(new Error("network"));
      await expect(pending).rejects.toMatchObject({ code: "network_error" });
    });

    const messages = channelMessagesOf(client);
    expect(messages.find(m => m.id === "m1")!.reactions).toEqual([]);
    expect(messages.find(m => m.id === "m2")!.parts).toEqual([{ type: "text", text: "edited live" }]);
  });
});

function channelMessagesOf(client: QueryClient): Message[] {
  return client.getQueryData<InfiniteData<Message[], string | undefined>>(queryKeys.channel("c1"))!.pages.flat();
}

describe("useCancelTurn", () => {
  it("POSTs the cancel request and resolves on 202", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useCancelTurn(), { wrapper: wrapperFor(makeClient()) });
    await act(async () => {
      await result.current.mutateAsync("t1");
    });
    const [path, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe("/api/v2/turns/t1/cancel");
    expect(init.method).toBe("POST");
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });

  it("surfaces a 409 when the turn already finished", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ error: { code: "conflict", message: "Turn already finished" } }, 409)),
    );
    const { result } = renderHook(() => useCancelTurn(), { wrapper: wrapperFor(makeClient()) });
    await act(async () => {
      await expect(result.current.mutateAsync("t1")).rejects.toMatchObject({ status: 409 });
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
  });
});

describe("activeAgentMessages", () => {
  it("keeps only agent messages whose turn is still running, oldest first", () => {
    const agent = (id: string, status: "streaming" | "done" | "queued") =>
      makeMessage({
        id,
        author: { kind: "agent", handle: "texera", name: "Texera" },
        agent: { turnId: id, status, steps: [] },
      });
    const messages = [makeMessage({ id: "u1" }), agent("a1", "streaming"), agent("a2", "done"), agent("a3", "queued")];
    expect(activeAgentMessages(messages).map(m => m.id)).toEqual(["a1", "a3"]);
    expect(activeAgentMessages([makeMessage({ id: "u2" })])).toEqual([]);
  });
});

describe("private chat", () => {
  const PRIVATE = makeChat({ id: "p1", visibility: "private", ownerUid: ME, title: "You + Texera" });
  const GROUP = makeChat({ id: "g1" });

  it("opens the private chat and upserts it into the chat list without duplicates", async () => {
    const client = makeClient();
    client.setQueryData(queryKeys.chats(7), [GROUP]);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(PRIVATE)),
    );

    const { result } = renderHook(() => useOpenPrivateChat(7), { wrapper: wrapperFor(client) });
    let opened: unknown;
    await act(async () => {
      opened = await result.current.mutateAsync();
    });

    expect(opened).toMatchObject({ id: "p1", visibility: "private" });
    const list = client.getQueryData<Array<{ id: string }>>(queryKeys.chats(7))!;
    expect(list.map(c => c.id)).toEqual(["g1", "p1"]);

    // A second open (the server returns the same chat) replaces the entry instead of adding one.
    await act(async () => {
      await result.current.mutateAsync();
    });
    const again = client.getQueryData<Array<{ id: string }>>(queryKeys.chats(7))!;
    expect(again.map(c => c.id)).toEqual(["g1", "p1"]);
  });

  it("the chat list hook sees the private chat after it is opened", async () => {
    const client = makeClient();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => (url.endsWith("/chats/private") ? jsonResponse(PRIVATE) : jsonResponse([GROUP]))),
    );
    const { result: chats } = renderHook(() => useChats(7), { wrapper: wrapperFor(client) });
    await waitFor(() => expect(chats.current.data).toHaveLength(1));

    const { result: open } = renderHook(() => useOpenPrivateChat(7), { wrapper: wrapperFor(client) });
    await act(async () => {
      await open.current.mutateAsync();
    });
    await waitFor(() => expect(chats.current.data?.map(c => c.id)).toEqual(["g1", "p1"]));
  });

  it("finds the caller's private chat and lists only group chats (pure helpers)", () => {
    const other = makeChat({ id: "p2", visibility: "private", ownerUid: 99 });
    const chats = [GROUP, other, PRIVATE];
    expect(privateChatOf(chats, ME)?.id).toBe("p1");
    expect(privateChatOf(chats, 42)).toBeUndefined();
    expect(privateChatOf(undefined, ME)).toBeUndefined();
    expect(groupChats(chats).map(c => c.id)).toEqual(["g1"]);
    expect(groupChats(undefined)).toEqual([]);
  });
});

describe("private chats: new chats, listing, rename and archive", () => {
  const GROUP = makeChat({ id: "g1" });
  const PRIVATE = makeChat({ id: "p1", visibility: "private", ownerUid: ME, title: "You + Texera" });
  const ARCHIVED = makeChat({
    id: "p0",
    visibility: "private",
    ownerUid: ME,
    title: "Old",
    archived: true,
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  const OLD = makeChat({
    id: "p1",
    visibility: "private",
    ownerUid: ME,
    title: "New chat",
    autoTitle: true,
    createdAt: "2026-02-01T00:00:00.000Z",
  });
  const RECENT = makeChat({
    id: "p2",
    visibility: "private",
    ownerUid: ME,
    title: "Recent",
    createdAt: "2026-01-15T00:00:00.000Z",
    lastMessageAt: "2026-03-01T00:00:00.000Z",
  });

  it("opens a brand-new private chat with { new: true } and adds it to the list", async () => {
    const client = makeClient();
    client.setQueryData(queryKeys.chats(7), [GROUP, OLD]);
    const fetchMock = vi.fn(async () => jsonResponse(makeChat({ id: "p3", visibility: "private", ownerUid: ME })));
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useOpenPrivateChat(7), { wrapper: wrapperFor(client) });
    await act(async () => {
      await result.current.mutateAsync({ new: true });
    });

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({ wid: 7, new: true });
    const list = client.getQueryData<Array<{ id: string }>>(queryKeys.chats(7))!;
    expect(list.map(c => c.id)).toEqual(["g1", "p1", "p3"]);
  });

  it("without options the open call sends only the workflow", async () => {
    const client = makeClient();
    const fetchMock = vi.fn(async () => jsonResponse(PRIVATE));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useOpenPrivateChat(7), { wrapper: wrapperFor(client) });
    await act(async () => {
      await result.current.mutateAsync();
    });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({ wid: 7 });
  });

  it("lists all private chats of the caller, archived included, newest activity first", () => {
    const other = makeChat({ id: "x", visibility: "private", ownerUid: 99, lastMessageAt: "2027-01-01T00:00:00.000Z" });
    const list = privateChatsOf([GROUP, OLD, ARCHIVED, RECENT, other], ME);
    expect(list.map(c => c.id)).toEqual(["p2", "p1", "p0"]);
    expect(privateChatsOf(undefined, ME)).toEqual([]);
  });

  it("renames or archives a chat and upserts the server copy into the list", async () => {
    const client = makeClient();
    client.setQueryData(queryKeys.chats(7), [GROUP, OLD]);
    const renamed = { ...OLD, title: "Sizing", autoTitle: false };
    const fetchMock = vi.fn(async () => jsonResponse(renamed));
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useUpdateChat(), { wrapper: wrapperFor(client) });
    await act(async () => {
      await result.current.mutateAsync({ chatId: "p1", patch: { title: "Sizing" } });
    });

    const [path, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe("/api/v2/chats/p1");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body as string)).toEqual({ title: "Sizing" });
    const list = client.getQueryData<Array<{ id: string; title: string; autoTitle: boolean }>>(queryKeys.chats(7))!;
    expect(list.map(c => [c.id, c.title, c.autoTitle])).toEqual([
      ["g1", "general", false],
      ["p1", "Sizing", false],
    ]);
  });

  it("a chat.updated frame from the chat topic renames and archives the chat in the list", () => {
    const client = makeClient();
    client.setQueryData(queryKeys.chats(7), [GROUP, { ...OLD, unreadCount: 3 }]);
    // Frames carry the chat without unreadCount; the cached unread count must survive.
    const { unreadCount: _unread, ...wire } = OLD;
    applyFrame(client, {
      type: "chat.updated",
      topic: "chat:p1",
      chat: { ...wire, title: "Auto named", autoTitle: false, archived: true },
    });
    const list = client.getQueryData<Array<{ id: string; title: string; archived: boolean; unreadCount: number }>>(
      queryKeys.chats(7),
    )!;
    expect(list.find(c => c.id === "p1")).toMatchObject({ title: "Auto named", archived: true, unreadCount: 3 });
  });
});

describe("useShareMessage", () => {
  it("inserts the shared message into the target channel, once, even when the socket frame follows", async () => {
    const client = makeClient();
    client.setQueryData(queryKeys.channel("g1"), {
      pages: [[makeMessage({ id: "m1", chatId: "g1" })]],
      pageParams: [undefined],
    });
    const shared = makeMessage({
      id: "s1",
      chatId: "g1",
      author: { kind: "system" },
      shared: { byUid: ME, byName: "me", agentName: "Texera" },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(shared, 201)),
    );

    const { result } = renderHook(() => useShareMessage(), { wrapper: wrapperFor(client) });
    await act(async () => {
      await result.current.mutateAsync({ messageId: "a1", targetChatId: "g1" });
    });
    expect(channelIds(client, "g1")).toEqual(["m1", "s1"]);

    // The socket frame for the same message arrives after the POST response.
    applyFrame(client, { type: "message.created", topic: "chat:g1", message: shared }, { currentUid: ME });
    expect(channelIds(client, "g1")).toEqual(["m1", "s1"]);
  });

  it("does not count the sharer's own share as unread", async () => {
    const client = makeClient();
    client.setQueryData(queryKeys.chats(7), [makeChat({ id: "g1", unreadCount: 0 })]);
    client.setQueryData(queryKeys.channel("g1"), { pages: [[]], pageParams: [undefined] });
    const shared = makeMessage({ id: "s1", chatId: "g1", author: { kind: "system" }, shared: null });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(shared, 201)),
    );

    const { result } = renderHook(() => useShareMessage(), { wrapper: wrapperFor(client) });
    await act(async () => {
      await result.current.mutateAsync({ messageId: "a1", targetChatId: "g1" });
    });
    expect(client.getQueryData<Array<{ unreadCount: number }>>(queryKeys.chats(7))![0]!.unreadCount).toBe(0);
  });
});

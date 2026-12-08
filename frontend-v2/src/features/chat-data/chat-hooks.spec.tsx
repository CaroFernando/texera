import { QueryClient, QueryClientProvider, type InfiniteData } from "@tanstack/react-query";
import type { Message } from "@texera-v2/protocol";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { queryKeys } from "@/lib/query";
import { useSession } from "@/lib/session";
import { jsonResponse, makeToken } from "@/lib/test-utils";
import { applyFrame } from "./cache";
import { activeAgentMessages, useCancelTurn, useChannel, useSendMessage, useToggleReaction } from "./chat-hooks";
import { makeMessage } from "./test-fixtures";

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

import { QueryClient, QueryClientProvider, type InfiniteData } from "@tanstack/react-query";
import type { AgentRun, Message, WorkflowAgentState } from "@texera-v2/protocol";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EventSocketLike } from "@/lib/events";
import { queryKeys } from "@/lib/query";
import { useSession } from "@/lib/session";
import { makeToken } from "@/lib/test-utils";
import { agentStateKey, runsKey } from "../workflow-state";
import { makeRun as makeWorkflowRun } from "../workflow-state/test-fixtures";
import { makeProposal as makeWorkflowProposal, makeState as makeWorkflowState } from "../workflow-state/test-fixtures";
import { TYPING_TTL_MS, useChatEvents } from "./use-chat-events";
import { followUpListsKey } from "./followups-cache";
import { makeMessage } from "./test-fixtures";

const ME = 1;

class FakeSocket implements EventSocketLike {
  static instances: FakeSocket[] = [];
  readyState = 0;
  onopen: ((ev: Event) => void) | null = null;
  onclose: ((ev: { code: number }) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  sent: Array<Record<string, unknown>> = [];

  readonly url: string;

  constructor(url: string) {
    this.url = url;
    FakeSocket.instances.push(this);
  }

  send(data: string) {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }

  close() {
    this.readyState = 3;
  }

  open() {
    this.readyState = 1;
    this.onopen?.(new Event("open"));
  }

  drop(code = 1006) {
    this.readyState = 3;
    this.onclose?.({ code });
  }

  receive(frame: unknown) {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
}

const socket = () => FakeSocket.instances[0]!;

function wrapperFor(client: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

function channelIds(client: QueryClient): string[] {
  const data = client.getQueryData<InfiniteData<Message[], string | undefined>>(queryKeys.channel("c1"));
  return data ? data.pages.flat().map(m => m.id) : [];
}

beforeEach(() => {
  FakeSocket.instances = [];
  vi.stubGlobal("WebSocket", FakeSocket);
  useSession.getState().signIn(
    makeToken({
      userId: ME,
      sub: "me",
      email: "me@example.com",
      role: "REGULAR",
      exp: Math.floor(Date.now() / 1000) + 3600,
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useChatEvents", () => {
  it("subscribes to the workflow and chat topics once the socket is open", () => {
    const client = new QueryClient();
    const { result } = renderHook(() => useChatEvents({ wid: 7, chatIds: ["c1"], activeChatId: null }), {
      wrapper: wrapperFor(client),
    });
    expect(result.current.status).toBe("connecting");
    expect(new URL(socket().url).searchParams.get("access-token")).toBeTruthy();

    act(() => socket().open());

    expect(result.current.status).toBe("open");
    expect(socket().sent).toEqual([{ type: "subscribe", topics: ["workflow:7", "chat:c1"] }]);
  });

  it("diffs chat topics when the chat list changes", () => {
    const client = new QueryClient();
    const { rerender } = renderHook(({ chatIds }) => useChatEvents({ wid: 7, chatIds, activeChatId: null }), {
      wrapper: wrapperFor(client),
      initialProps: { chatIds: ["c1"] },
    });
    act(() => socket().open());
    socket().sent = [];

    rerender({ chatIds: ["c1", "c2"] });
    expect(socket().sent).toEqual([{ type: "subscribe", topics: ["chat:c2"] }]);

    socket().sent = [];
    rerender({ chatIds: ["c2"] });
    expect(socket().sent).toEqual([{ type: "unsubscribe", topics: ["chat:c1"] }]);
  });

  it("applies message frames to the caches", () => {
    const client = new QueryClient();
    client.setQueryData(queryKeys.channel("c1"), { pages: [[makeMessage({ id: "m1" })]], pageParams: [undefined] });
    renderHook(() => useChatEvents({ wid: 7, chatIds: ["c1"], activeChatId: null }), { wrapper: wrapperFor(client) });
    act(() => socket().open());

    act(() =>
      socket().receive({
        type: "message.created",
        topic: "chat:c1",
        message: makeMessage({ id: "m2", author: { kind: "user", uid: 2, name: "bob" } }),
      }),
    );

    expect(channelIds(client)).toEqual(["m1", "m2"]);
  });

  it("exposes typing from other users and expires it after 5 s", () => {
    vi.useFakeTimers();
    const client = new QueryClient();
    const { result } = renderHook(() => useChatEvents({ wid: 7, chatIds: ["c1"], activeChatId: null }), {
      wrapper: wrapperFor(client),
    });
    act(() => socket().open());

    act(() =>
      socket().receive({
        type: "typing",
        topic: "chat:c1",
        chatId: "c1",
        threadRootId: null,
        user: { uid: 2, name: "bob" },
      }),
    );
    expect(result.current.typing).toEqual({ c1: [{ uid: 2, name: "bob", threadRootId: null }] });

    act(() => {
      vi.advanceTimersByTime(TYPING_TTL_MS - 1);
    });
    expect(result.current.typing.c1).toHaveLength(1);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.typing).toEqual({});
  });

  it("ignores the signed-in user's own typing", () => {
    const client = new QueryClient();
    const { result } = renderHook(() => useChatEvents({ wid: 7, chatIds: ["c1"], activeChatId: null }), {
      wrapper: wrapperFor(client),
    });
    act(() => socket().open());
    act(() =>
      socket().receive({
        type: "typing",
        topic: "chat:c1",
        chatId: "c1",
        threadRootId: null,
        user: { uid: ME, name: "me" },
      }),
    );
    expect(result.current.typing).toEqual({});
  });

  it("keeps typing for thread and channel separate and sends typing frames", () => {
    const client = new QueryClient();
    const { result } = renderHook(() => useChatEvents({ wid: 7, chatIds: ["c1"], activeChatId: null }), {
      wrapper: wrapperFor(client),
    });
    act(() => socket().open());
    act(() =>
      socket().receive({
        type: "typing",
        topic: "chat:c1",
        chatId: "c1",
        threadRootId: "r1",
        user: { uid: 2, name: "bob" },
      }),
    );
    expect(result.current.typing.c1).toEqual([{ uid: 2, name: "bob", threadRootId: "r1" }]);

    act(() => result.current.sendTyping("c1", "r1"));
    expect(socket().sent.at(-1)).toEqual({ type: "typing", chatId: "c1", threadRootId: "r1" });
  });
});

describe("useChatEvents reconnect", () => {
  it("refetches the caches once after a reconnect, not on the first open", () => {
    vi.useFakeTimers();
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    renderHook(() => useChatEvents({ wid: 7, chatIds: ["c1"], activeChatId: null }), { wrapper: wrapperFor(client) });

    act(() => socket().open());
    expect(invalidate).not.toHaveBeenCalled();

    act(() => socket().drop(1006));
    act(() => {
      vi.advanceTimersByTime(500);
    });
    act(() => FakeSocket.instances[1]!.open());

    expect(invalidate.mock.calls.map(c => (c[0] as { queryKey: unknown }).queryKey)).toEqual([
      queryKeys.chatLists,
      queryKeys.channels,
      queryKeys.commentLists,
      queryKeys.threads,
      queryKeys.members(7),
      followUpListsKey,
      agentStateKey(7),
      runsKey(7),
    ]);
  });
});

describe("useChatEvents message.delta", () => {
  it("applies streamed text to the channel cache", () => {
    const client = new QueryClient();
    client.setQueryData(queryKeys.channel("c1"), {
      pages: [
        [
          makeMessage({
            id: "a1",
            author: { kind: "agent", handle: "texera", name: "Texera" },
            agent: { turnId: "t1", status: "streaming", steps: [] },
            parts: [{ type: "text", text: "Hel" }],
          }),
        ],
      ],
      pageParams: [undefined],
    });
    renderHook(() => useChatEvents({ wid: 7, chatIds: ["c1"], activeChatId: "c1" }), { wrapper: wrapperFor(client) });
    act(() => socket().open());

    act(() =>
      socket().receive({ type: "message.delta", topic: "chat:c1", chatId: "c1", messageId: "a1", textDelta: "lo" }),
    );

    const data = client.getQueryData<InfiniteData<Message[], string | undefined>>(queryKeys.channel("c1"))!;
    expect(data.pages.flat()[0]!.parts).toEqual([{ type: "text", text: "Hello" }]);
  });
});

describe("useChatEvents workflow frames", () => {
  it("routes proposal frames into the agent state cache", () => {
    const client = new QueryClient();
    client.setQueryData(agentStateKey(7), makeWorkflowState());
    renderHook(() => useChatEvents({ wid: 7, chatIds: ["c1"], activeChatId: null }), { wrapper: wrapperFor(client) });
    act(() => socket().open());

    act(() =>
      socket().receive({ type: "proposal.created", topic: "workflow:7", proposal: makeWorkflowProposal({ id: "p1" }) }),
    );

    expect(client.getQueryData<WorkflowAgentState>(agentStateKey(7))!.proposals.map(p => p.id)).toEqual(["p1"]);
  });
});

describe("useChatEvents run frames", () => {
  it("routes run frames into the runs cache", () => {
    const client = new QueryClient();
    client.setQueryData(runsKey(7), [makeWorkflowRun({ id: "r1", status: "queued" })]);
    renderHook(() => useChatEvents({ wid: 7, chatIds: ["c1"], activeChatId: null }), { wrapper: wrapperFor(client) });
    act(() => socket().open());

    act(() =>
      socket().receive({
        type: "run.updated",
        topic: "workflow:7",
        run: makeWorkflowRun({ id: "r1", status: "running" }),
      }),
    );

    expect(client.getQueryData<AgentRun[]>(runsKey(7))![0]?.status).toBe("running");
  });
});

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { FollowUp } from "@texera-v2/protocol";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSession } from "@/lib/session";
import { jsonResponse, makeToken } from "@/lib/test-utils";
import { followUpsKey } from "./followups-cache";
import { useCancelFollowUp, useFollowUp, useFollowUps } from "./followups-hooks";
import { makeFollowUp } from "./test-fixtures";

function makeClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
}

function wrapperFor(client: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

beforeEach(() => {
  useSession.getState().signIn(
    makeToken({
      userId: 1,
      sub: "me",
      email: "me@example.com",
      role: "REGULAR",
      exp: Math.floor(Date.now() / 1000) + 3600,
    }),
  );
});

describe("useFollowUps", () => {
  it("loads the list of a chat", async () => {
    const fetchMock = vi.fn(async (_url: string) => jsonResponse([makeFollowUp({ id: "f1" })]));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useFollowUps("c1"), { wrapper: wrapperFor(makeClient()) });
    await waitFor(() => expect(result.current.data?.map(f => f.id)).toEqual(["f1"]));
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/v2/chats/c1/followups");
  });

  it("does not fetch when the chat is null", () => {
    const fetchMock = vi.fn(async () => jsonResponse([]));
    vi.stubGlobal("fetch", fetchMock);
    renderHook(() => useFollowUps(null), { wrapper: wrapperFor(makeClient()) });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("useFollowUp", () => {
  it("selects one row from the chat's list", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse([makeFollowUp({ id: "f1" }), makeFollowUp({ id: "f2", status: "done" })])),
    );
    const { result } = renderHook(() => useFollowUp("c1", "f2"), { wrapper: wrapperFor(makeClient()) });
    await waitFor(() => expect(result.current?.status).toBe("done"));
  });

  it("returns undefined for a null id", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse([])),
    );
    const { result } = renderHook(() => useFollowUp("c1", null), { wrapper: wrapperFor(makeClient()) });
    expect(result.current).toBeUndefined();
  });
});

describe("useCancelFollowUp", () => {
  it("DELETEs the follow-up and writes the returned row into the cache", async () => {
    const client = makeClient();
    client.setQueryData<FollowUp[]>(followUpsKey("c1"), [
      makeFollowUp({ id: "f2", createdAt: "2026-01-02T00:00:00.000Z" }),
      makeFollowUp({ id: "f1" }),
    ]);
    const cancelled = makeFollowUp({
      id: "f2",
      createdAt: "2026-01-02T00:00:00.000Z",
      status: "cancelled",
      detail: "Cancelled by me",
    });
    const fetchMock = vi.fn(async () => jsonResponse(cancelled));
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useCancelFollowUp(), { wrapper: wrapperFor(client) });
    await act(async () => {
      await result.current.mutateAsync("f2");
    });

    const [path, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe("/api/v2/followups/f2");
    expect(init.method).toBe("DELETE");
    const list = client.getQueryData<FollowUp[]>(followUpsKey("c1"));
    expect(list?.map(f => f.id)).toEqual(["f2", "f1"]);
    expect(list?.[0]).toMatchObject({ status: "cancelled", detail: "Cancelled by me" });
  });

  it("leaves the cache alone when the chat list was never loaded", async () => {
    const client = makeClient();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(makeFollowUp({ id: "f1", status: "cancelled" }))),
    );
    const { result } = renderHook(() => useCancelFollowUp(), { wrapper: wrapperFor(client) });
    await act(async () => {
      await result.current.mutateAsync("f1");
    });
    expect(client.getQueryData(followUpsKey("c1"))).toBeUndefined();
  });

  it("surfaces 409 and does not touch the cache", async () => {
    const client = makeClient();
    client.setQueryData<FollowUp[]>(followUpsKey("c1"), [makeFollowUp({ id: "f1", status: "done" })]);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ error: { code: "conflict", message: "Follow-up is not pending" } }, 409)),
    );
    const { result } = renderHook(() => useCancelFollowUp(), { wrapper: wrapperFor(client) });
    await act(async () => {
      await expect(result.current.mutateAsync("f1")).rejects.toMatchObject({ status: 409 });
    });
    expect(client.getQueryData<FollowUp[]>(followUpsKey("c1"))?.[0]?.status).toBe("done");
  });
});

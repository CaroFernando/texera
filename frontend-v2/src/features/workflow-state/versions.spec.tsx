import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { queryKeys } from "@/lib/query";
import { jsonResponse } from "@/lib/test-utils";
import { useCloneVersion, useRestoreVersion, useVersionContent, useVersions, versionsKey } from "./versions";

function makeClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
}

function wrapperFor(client: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

describe("version hooks", () => {
  it("useVersions loads the version list", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse([{ vId: 3, creationTime: 1, content: "{}", importance: false }])),
    );
    const { result } = renderHook(() => useVersions(7), { wrapper: wrapperFor(makeClient()) });
    await waitFor(() => expect(result.current.data?.[0]?.vId).toBe(3));
  });

  it("useVersionContent is idle while no version is selected", () => {
    const fetchMock = vi.fn(async () => jsonResponse({ content: "{}" }));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useVersionContent(7, null), { wrapper: wrapperFor(makeClient()) });
    expect(result.current.fetchStatus).toBe("idle");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("useVersionContent loads the parsed content of the selected version", async () => {
    const content = { operators: [{ operatorID: "scan" }], links: [] };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ wid: 7, name: "wf", content: JSON.stringify(content) })),
    );
    const { result } = renderHook(() => useVersionContent(7, 3), { wrapper: wrapperFor(makeClient()) });
    await waitFor(() => expect(result.current.data?.operators[0]?.operatorID).toBe("scan"));
  });

  it("restore refreshes the version list", async () => {
    const client = makeClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 200 })),
    );
    const { result } = renderHook(() => useRestoreVersion(7), { wrapper: wrapperFor(client) });
    await act(async () => {
      await result.current.mutateAsync(3);
    });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: versionsKey(7) });
  });

  it("clone refreshes the workflow list and resolves to the new id", async () => {
    const client = makeClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(42)),
    );
    const { result } = renderHook(() => useCloneVersion(), { wrapper: wrapperFor(client) });
    let wid = 0;
    await act(async () => {
      wid = await result.current.mutateAsync({ vid: 3 });
    });
    expect(wid).toBe(42);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.workflows });
  });
});

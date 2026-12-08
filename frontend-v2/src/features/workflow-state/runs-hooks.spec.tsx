import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AgentRun } from "@texera-v2/protocol";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { AgentConflictError } from "@/lib/api/agent-state";
import { jsonResponse } from "@/lib/test-utils";
import { useApproveRun, useCancelRun, useRun, useRunResult, useWorkflowRuns } from "./runs-hooks";
import { runsKey } from "./runs";
import { makeRun } from "./test-fixtures";

function makeClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
}

function wrapperFor(client: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

const cached = (client: QueryClient) => client.getQueryData<AgentRun[]>(runsKey(7))!;

describe("run hooks", () => {
  it("useWorkflowRuns loads the list", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse([makeRun({ id: "r1" })])),
    );
    const { result } = renderHook(() => useWorkflowRuns(7), { wrapper: wrapperFor(makeClient()) });
    await waitFor(() => expect(result.current.data?.[0]?.id).toBe("r1"));
  });

  it("useRun finds the run in the list cache", async () => {
    const client = makeClient();
    client.setQueryData(runsKey(7), [makeRun({ id: "r1" }), makeRun({ id: "r2", number: 2 })]);
    const fetchMock = vi.fn(async () => jsonResponse(makeRun({ id: "x" })));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useRun(7, "r2"), { wrapper: wrapperFor(client) });
    expect(result.current?.id).toBe("r2");
    expect(fetchMock).not.toHaveBeenCalledWith("/api/v2/runs/r2", expect.anything());
  });

  it("useRunResult fetches an operator's rows and stays idle without an operator", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ operatorId: "op1", resultMode: "table", rows: [{ a: 1 }], totalRowCount: 1, truncated: false }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const client = makeClient();
    const idle = renderHook(() => useRunResult("r1", null), { wrapper: wrapperFor(client) });
    expect(idle.result.current.fetchStatus).toBe("idle");

    const { result } = renderHook(() => useRunResult("r1", "op1"), { wrapper: wrapperFor(client) });
    await waitFor(() => expect(result.current.data?.rows).toEqual([{ a: 1 }]));
    expect(String((fetchMock.mock.calls[0] as unknown as [string])[0])).toBe("/api/v2/runs/r1/result?operatorId=op1");
  });
});

describe("run action mutations", () => {
  it("approve updates the run in the cache", async () => {
    const client = makeClient();
    client.setQueryData(runsKey(7), [makeRun({ id: "r1", status: "pending_approval" })]);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(makeRun({ id: "r1", status: "queued" }))),
    );
    const { result } = renderHook(() => useApproveRun(), { wrapper: wrapperFor(client) });
    await act(async () => {
      await result.current.mutateAsync("r1");
    });
    expect(cached(client)[0]?.status).toBe("queued");
  });

  it("a 409 that carries the current run stores it in the cache", async () => {
    const client = makeClient();
    client.setQueryData(runsKey(7), [makeRun({ id: "r1", status: "pending_approval" })]);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({ message: "Run is not pending", run: makeRun({ id: "r1", status: "running" }) }, 409),
      ),
    );
    const { result } = renderHook(() => useCancelRun(), { wrapper: wrapperFor(client) });
    await act(async () => {
      await expect(result.current.mutateAsync("r1")).rejects.toBeInstanceOf(AgentConflictError);
    });
    expect(cached(client)[0]?.status).toBe("running");
  });

  it("a 409 without a run leaves the cache alone", async () => {
    const client = makeClient();
    client.setQueryData(runsKey(7), [makeRun({ id: "r1", status: "pending_approval" })]);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ message: "Run is not pending" }, 409)),
    );
    const { result } = renderHook(() => useApproveRun(), { wrapper: wrapperFor(client) });
    await act(async () => {
      await expect(result.current.mutateAsync("r1")).rejects.toBeInstanceOf(AgentConflictError);
    });
    expect(cached(client)[0]?.status).toBe("pending_approval");
  });
});

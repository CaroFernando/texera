import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AgentConflictError, type AcceptResult } from "@/lib/api/agent-state";
import { jsonResponse } from "@/lib/test-utils";
import {
  useAcceptProposal,
  useBreakLock,
  useRevertProposal,
  useRejectProposal,
  useResolveAnnotation,
  useUpdateAgentSettings,
  useWorkflowAgentState,
} from "./hooks";
import { agentStateKey } from "./state";
import { makeAnnotation, makeLock, makeProposal, makeState } from "./test-fixtures";
import type { WorkflowAgentState } from "@texera-v2/protocol";

function makeClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
}

function wrapperFor(client: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

const cached = (client: QueryClient) => client.getQueryData<WorkflowAgentState>(agentStateKey(7))!;

describe("useWorkflowAgentState", () => {
  it("loads the workflow's agent state", async () => {
    const state = makeState({ proposals: [makeProposal({ id: "p1" })] });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(state)),
    );
    const client = makeClient();
    const { result } = renderHook(() => useWorkflowAgentState(7), { wrapper: wrapperFor(client) });
    await waitFor(() => expect(result.current.data?.proposals[0]?.id).toBe("p1"));
    expect(client.getQueryData(agentStateKey(7))).toEqual(state);
  });
});

describe("agent state mutations", () => {
  it("accept updates the proposal in the cache", async () => {
    const client = makeClient();
    client.setQueryData(agentStateKey(7), makeState({ proposals: [makeProposal({ id: "p1" })] }));
    const accepted = makeProposal({ id: "p1", status: "accepted" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ proposal: accepted, warnings: ["w"] })),
    );

    const { result } = renderHook(() => useAcceptProposal(), { wrapper: wrapperFor(client) });
    const response = await result.current.mutateAsync("p1");

    expect((response as AcceptResult).warnings).toEqual(["w"]);
    expect(cached(client).proposals[0]?.status).toBe("accepted");
  });

  it("accept 409 stores the stale proposal from the error body", async () => {
    const client = makeClient();
    client.setQueryData(agentStateKey(7), makeState({ proposals: [makeProposal({ id: "p1" })] }));
    const stale = makeProposal({
      id: "p1",
      status: "stale",
      conflicts: [{ entityId: "op1", label: "Filter", by: "ana" }],
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ proposal: stale }, 409)),
    );

    const { result } = renderHook(() => useAcceptProposal(), { wrapper: wrapperFor(client) });
    await expect(result.current.mutateAsync("p1")).rejects.toBeInstanceOf(AgentConflictError);

    expect(cached(client).proposals[0]).toMatchObject({ status: "stale", conflicts: [{ label: "Filter" }] });
  });

  it("reject updates the proposal", async () => {
    const client = makeClient();
    client.setQueryData(agentStateKey(7), makeState({ proposals: [makeProposal({ id: "p1" })] }));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ proposal: makeProposal({ id: "p1", status: "rejected" }) })),
    );
    const { result } = renderHook(() => useRejectProposal(), { wrapper: wrapperFor(client) });
    await result.current.mutateAsync("p1");
    expect(cached(client).proposals[0]?.status).toBe("rejected");
  });

  it("revert 409 leaves the cache alone and rejects with the conflicts", async () => {
    const client = makeClient();
    client.setQueryData(agentStateKey(7), makeState({ proposals: [makeProposal({ id: "p1", status: "accepted" })] }));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({ message: "Changed since", conflicts: [{ entityId: "op1", label: "Filter", by: null }] }, 409),
      ),
    );
    const { result } = renderHook(() => useRevertProposal(), { wrapper: wrapperFor(client) });
    await expect(result.current.mutateAsync("p1")).rejects.toMatchObject({
      status: 409,
      body: { conflicts: [{ label: "Filter" }] },
    });
    expect(cached(client).proposals[0]?.status).toBe("accepted");
  });

  it("break lock removes the lock from the cache", async () => {
    const client = makeClient();
    client.setQueryData(
      agentStateKey(7),
      makeState({ locks: [makeLock({ operatorId: "op1" }), makeLock({ operatorId: "op2" })] }),
    );
    const fetchMock = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useBreakLock(7), { wrapper: wrapperFor(client) });
    await result.current.mutateAsync("op1");
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe("/api/v2/workflows/7/locks/op1/break");
    expect(cached(client).locks.map(l => l.operatorId)).toEqual(["op2"]);
  });

  it("resolving an annotation removes it from the cache", async () => {
    const client = makeClient();
    client.setQueryData(agentStateKey(7), makeState({ annotations: [makeAnnotation({ id: "n1" })] }));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ annotation: makeAnnotation({ id: "n1", status: "resolved" }) })),
    );
    const { result } = renderHook(() => useResolveAnnotation(), { wrapper: wrapperFor(client) });
    await result.current.mutateAsync("n1");
    expect(cached(client).annotations).toEqual([]);
  });

  it("settings update replaces the settings in the cache", async () => {
    const client = makeClient();
    client.setQueryData(agentStateKey(7), makeState());
    const settings = { ...makeState().settings, edit: "auto" as const, runMaxPerTurn: 5 };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(settings)),
    );
    const { result } = renderHook(() => useUpdateAgentSettings(7), { wrapper: wrapperFor(client) });
    await result.current.mutateAsync({ edit: "auto", runMaxPerTurn: 5 });
    expect(cached(client).settings).toMatchObject({ edit: "auto", runMaxPerTurn: 5 });
  });
});

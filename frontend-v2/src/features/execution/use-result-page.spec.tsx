import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { jsonResponse } from "../../lib/test-utils";
import { useLatestExecution, useResultPage } from "./use-result-page";
import type { OperatorResultUpdate } from "./store";

const page = (value: number) => ({
  table: [{ value }],
  schema: [{ attributeName: "value", attributeType: "integer" }],
  rowCount: 1,
});

function makeWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, wrapper };
}

/** The request paths the stubbed fetch received, in order. */
function requestedUrls(fetchMock: ReturnType<typeof vi.fn>): string[] {
  return fetchMock.mock.calls.map(call => String((call as unknown as [string])[0]));
}

describe("useResultPage", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn(async () => jsonResponse(page(1)));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("fetches the requested page from result-service", async () => {
    const { wrapper } = makeWrapper();
    const { result } = renderHook(
      () => useResultPage({ executionId: 9, operatorId: "op-1", pageIndex: 2, pageSize: 25 }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.data).toEqual(page(1)));
    const [url] = requestedUrls(fetchMock);
    expect(url).toContain("/api/results/executions/9/operators/op-1/pages?");
    expect(url).toContain("pageIndex=2");
    expect(url).toContain("pageSize=25");
    expect(url).toContain("port=0");
  });

  it("does not fetch without an execution id", () => {
    const { wrapper } = makeWrapper();
    const { result } = renderHook(
      () => useResultPage({ executionId: null, operatorId: "op-1", pageIndex: 1, pageSize: 10 }),
      { wrapper },
    );
    expect(result.current.fetchStatus).toBe("idle");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not refetch on mount", async () => {
    const { wrapper } = makeWrapper();
    const update: OperatorResultUpdate = { totalRows: 10, dirtyPages: [1] };
    const { result } = renderHook(
      () => useResultPage({ executionId: 9, operatorId: "op-1", pageIndex: 1, pageSize: 10, resultUpdate: update }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("refetches when the engine marks this page dirty", async () => {
    const { wrapper } = makeWrapper();
    const { result, rerender } = renderHook(
      (props: { resultUpdate?: OperatorResultUpdate }) =>
        useResultPage({ executionId: 9, operatorId: "op-1", pageIndex: 1, pageSize: 10, ...props }),
      { wrapper, initialProps: { resultUpdate: { totalRows: 10, dirtyPages: [] as number[] } } },
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    rerender({ resultUpdate: { totalRows: 10, dirtyPages: [1] as number[] } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });

  it("does not refetch when only other pages are dirty", async () => {
    const { wrapper } = makeWrapper();
    const { result, rerender } = renderHook(
      (props: { resultUpdate?: OperatorResultUpdate }) =>
        useResultPage({ executionId: 9, operatorId: "op-1", pageIndex: 1, pageSize: 10, ...props }),
      { wrapper, initialProps: { resultUpdate: { totalRows: 30, dirtyPages: [] as number[] } } },
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    rerender({ resultUpdate: { totalRows: 30, dirtyPages: [2, 3] as number[] } });
    // Give any erroneous refetch a chance to start before asserting.
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("refetches when the total row count changes", async () => {
    const { wrapper } = makeWrapper();
    const { result, rerender } = renderHook(
      (props: { resultUpdate?: OperatorResultUpdate }) =>
        useResultPage({ executionId: 9, operatorId: "op-1", pageIndex: 1, pageSize: 10, ...props }),
      { wrapper, initialProps: { resultUpdate: { totalRows: 10, dirtyPages: [] as number[] } } },
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    rerender({ resultUpdate: { totalRows: 20, dirtyPages: [] as number[] } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });

  it("keeps the previous page on screen while a new page loads", async () => {
    const { wrapper } = makeWrapper();
    fetchMock.mockImplementation(async () => jsonResponse(page(fetchMock.mock.calls.length)));
    const { result, rerender } = renderHook(
      (props: { pageIndex: number }) => useResultPage({ executionId: 9, operatorId: "op-1", pageSize: 10, ...props }),
      { wrapper, initialProps: { pageIndex: 1 } },
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    const first = result.current.data;

    rerender({ pageIndex: 2 });
    expect(result.current.data).toEqual(first);
    await waitFor(() => expect(result.current.data).not.toEqual(first));
  });
});

describe("useLatestExecution", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("uses the store's execution id without querying", () => {
    const fetchMock = vi.fn(async () => jsonResponse({ eid: 1 }));
    vi.stubGlobal("fetch", fetchMock);
    const { wrapper } = makeWrapper();
    const { result } = renderHook(() => useLatestExecution(5, 42), { wrapper });
    expect(result.current.executionId).toBe(42);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("restores the latest execution after a reload when the store has none", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ eid: 77 })),
    );
    const { wrapper } = makeWrapper();
    const { result } = renderHook(() => useLatestExecution(5, null), { wrapper });
    await waitFor(() => expect(result.current.executionId).toBe(77));
  });

  it("ignores the server's execution while a run is in flight", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ eid: 77 }));
    vi.stubGlobal("fetch", fetchMock);
    const { wrapper } = makeWrapper();
    const { result } = renderHook(() => useLatestExecution(5, null, true), { wrapper });
    expect(result.current.executionId).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses the server's execution again once the run ends", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ eid: 77 })),
    );
    const { wrapper } = makeWrapper();
    const { result, rerender } = renderHook(
      (props: { inFlight: boolean }) => useLatestExecution(5, null, props.inFlight),
      { wrapper, initialProps: { inFlight: true } },
    );
    expect(result.current.executionId).toBeNull();
    rerender({ inFlight: false });
    await waitFor(() => expect(result.current.executionId).toBe(77));
  });

  it("has no execution when the workflow never ran (404)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ message: "none" }, 404)),
    );
    const { wrapper } = makeWrapper();
    const { result } = renderHook(() => useLatestExecution(5, null), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.executionId).toBeNull();
  });
});

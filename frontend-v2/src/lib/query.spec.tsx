/**
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./api/client";
import { dashboardRow, jsonResponse } from "./test-utils";
import { createQueryClient, queryKeys, useCreateWorkflow, useDeleteWorkflow, useWorkflows } from "./query";

function wrapperFor(client: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

/** Routes fetch by "METHOD path" so each test controls what the server answers. */
function routeFetch(routes: Record<string, () => Response>) {
  const fn = vi.fn(async (input: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${input}`;
    const route = routes[key];
    if (!route) throw new Error(`Unexpected request: ${key}`);
    return route();
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

describe("createQueryClient", () => {
  it("disables refetch on window focus", () => {
    const client = createQueryClient();
    expect(client.getDefaultOptions().queries?.refetchOnWindowFocus).toBe(false);
  });

  it("never retries 4xx ApiErrors", () => {
    const retry = createQueryClient().getDefaultOptions().queries?.retry as (count: number, error: unknown) => boolean;
    expect(retry(1, new ApiError(403, "no"))).toBe(false);
    expect(retry(1, new ApiError(401, "no"))).toBe(false);
  });

  it("retries other failures exactly once", () => {
    const retry = createQueryClient().getDefaultOptions().queries?.retry as (count: number, error: unknown) => boolean;
    expect(retry(1, new ApiError(500, "boom"))).toBe(true);
    expect(retry(2, new ApiError(500, "boom"))).toBe(false);
    expect(retry(1, new TypeError("network"))).toBe(true);
  });
});

describe("useWorkflows", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("loads and returns the sorted workflow summaries", async () => {
    routeFetch({
      "GET /api/workflow/list": () => jsonResponse([dashboardRow(1, "older", 10), dashboardRow(2, "newer", 20)]),
    });
    const client = createQueryClient();

    const { result } = renderHook(() => useWorkflows(), { wrapper: wrapperFor(client) });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.map(w => w.name)).toEqual(["newer", "older"]);
    expect(client.getQueryData(queryKeys.workflows)).toEqual(result.current.data);
  });

  it("surfaces an error when the list request fails", async () => {
    routeFetch({ "GET /api/workflow/list": () => jsonResponse({ message: "nope" }, 403) });
    const client = createQueryClient();

    const { result } = renderHook(() => useWorkflows(), { wrapper: wrapperFor(client) });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toMatchObject({ status: 403 });
  });
});

describe("useCreateWorkflow", () => {
  it("creates the workflow and invalidates the workflows query so it refetches", async () => {
    let listed = [dashboardRow(1, "existing", 10)];
    const fetchMock = routeFetch({
      "GET /api/workflow/list": () => jsonResponse(listed),
      "POST /api/workflow/create": () => {
        listed = [...listed, dashboardRow(2, "fresh", 99)];
        return jsonResponse(dashboardRow(2, "fresh", 99));
      },
    });
    const client = createQueryClient();
    const wrapper = wrapperFor(client);

    const list = renderHook(() => useWorkflows(), { wrapper });
    await waitFor(() => expect(list.result.current.isSuccess).toBe(true));
    expect(list.result.current.data).toHaveLength(1);

    const create = renderHook(() => useCreateWorkflow(), { wrapper });
    await act(async () => {
      await create.result.current.mutateAsync("fresh");
    });

    await waitFor(() => expect(list.result.current.data).toHaveLength(2));
    const listCalls = fetchMock.mock.calls.filter(([input]) => input === "/api/workflow/list");
    expect(listCalls.length).toBeGreaterThanOrEqual(2);
  });
});

describe("useDeleteWorkflow", () => {
  it("removes the workflow optimistically, then keeps it removed after a successful delete", async () => {
    let deleted = false;
    routeFetch({
      "GET /api/workflow/list": () =>
        jsonResponse(
          deleted ? [dashboardRow(2, "keep", 10)] : [dashboardRow(1, "gone", 20), dashboardRow(2, "keep", 10)],
        ),
      "POST /api/workflow/delete": () => {
        deleted = true;
        return new Response(null, { status: 204 });
      },
    });
    const client = createQueryClient();
    const wrapper = wrapperFor(client);

    const list = renderHook(() => useWorkflows(), { wrapper });
    await waitFor(() => expect(list.result.current.data).toHaveLength(2));

    const del = renderHook(() => useDeleteWorkflow(), { wrapper });
    await act(async () => {
      await del.result.current.mutateAsync(1);
    });

    await waitFor(() => expect(list.result.current.data?.map(w => w.wid)).toEqual([2]));
  });

  it("rolls the list back to its previous contents when the delete is refused with 403", async () => {
    routeFetch({
      "GET /api/workflow/list": () => jsonResponse([dashboardRow(1, "someone-elses", 20), dashboardRow(2, "mine", 10)]),
      "POST /api/workflow/delete": () => jsonResponse({ message: "Only the owner can delete" }, 403),
    });
    const client = createQueryClient();
    const wrapper = wrapperFor(client);

    const list = renderHook(() => useWorkflows(), { wrapper });
    await waitFor(() => expect(list.result.current.data).toHaveLength(2));
    const before = list.result.current.data;

    const del = renderHook(() => useDeleteWorkflow(), { wrapper });
    await act(async () => {
      await expect(del.result.current.mutateAsync(1)).rejects.toMatchObject({ status: 403 });
    });

    await waitFor(() => expect(del.result.current.isError).toBe(true));
    expect(client.getQueryData(queryKeys.workflows)).toEqual(before);
    expect(list.result.current.data?.map(w => w.wid)).toEqual([1, 2]);
  });
});

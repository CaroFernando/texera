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

import { HealthResponseSchema } from "@texera-v2/protocol";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSession } from "../session";
import { jsonResponse, makeToken } from "../test-utils";
import { ApiError, apiFetch } from "./client";

const token = makeToken({ sub: "alice", userId: 1, exp: 4_000_000_000 });

function stubFetch(response: Response | (() => Response)) {
  const fn = vi.fn(async (_input: string, _init?: RequestInit) =>
    typeof response === "function" ? response() : response,
  );
  vi.stubGlobal("fetch", fn);
  return fn;
}

function lastInit(fn: ReturnType<typeof stubFetch>): RequestInit {
  return (fn.mock.calls[0] as unknown as [string, RequestInit])[1];
}

describe("apiFetch", () => {
  beforeEach(() => {
    useSession.getState().signOut();
  });

  it("sends no Authorization header when signed out", async () => {
    const fetchMock = stubFetch(jsonResponse({ ok: true }));
    await apiFetch("/api/x");

    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe("/api/x");
    expect(new Headers(lastInit(fetchMock).headers).has("authorization")).toBe(false);
  });

  it("sends Authorization: Bearer <token> when signed in", async () => {
    useSession.getState().signIn(token);
    const fetchMock = stubFetch(jsonResponse({ ok: true }));
    await apiFetch("/api/x");

    expect(new Headers(lastInit(fetchMock).headers).get("authorization")).toBe(`Bearer ${token}`);
  });

  it("serializes a body as JSON with a JSON content type and uses the given method", async () => {
    const fetchMock = stubFetch(jsonResponse({ ok: true }));
    await apiFetch("/api/x", { method: "POST", body: { a: 1 } });

    const init = lastInit(fetchMock);
    expect(init.method).toBe("POST");
    expect(init.body).toBe(JSON.stringify({ a: 1 }));
    expect(new Headers(init.headers).get("content-type")).toBe("application/json");
  });

  it("omits the body and content type when there is no body", async () => {
    const fetchMock = stubFetch(jsonResponse({ ok: true }));
    await apiFetch("/api/x");

    const init = lastInit(fetchMock);
    expect(init.method).toBe("GET");
    expect(init.body).toBeUndefined();
    expect(new Headers(init.headers).has("content-type")).toBe(false);
  });

  it("returns undefined for a 204 response", async () => {
    stubFetch(new Response(null, { status: 204 }));
    await expect(apiFetch<void>("/api/x", { method: "POST" })).resolves.toBeUndefined();
  });

  it("returns undefined for an empty 200 response when no schema is given", async () => {
    stubFetch(new Response("", { status: 200 }));
    await expect(apiFetch<void>("/api/x")).resolves.toBeUndefined();
  });

  it("validates the response with the schema and returns the parsed value", async () => {
    stubFetch(jsonResponse({ status: "ok", service: "agent-service-v2", version: "1", db: "up" }));
    const res = await apiFetch("/api/v2/health", { schema: HealthResponseSchema });
    expect(res.db).toBe("up");
  });

  it("throws ApiError invalid_response (status 0) when the body does not match the schema", async () => {
    stubFetch(jsonResponse({ status: "ok", db: "maybe" }));
    const error = await apiFetch("/api/v2/health", { schema: HealthResponseSchema }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 0, code: "invalid_response" });
  });

  it("throws invalid_response when a schema is given but the body is empty", async () => {
    stubFetch(new Response(null, { status: 204 }));
    const error = await apiFetch("/api/v2/health", { schema: HealthResponseSchema }).catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 0, code: "invalid_response" });
  });

  it("throws invalid_response when a 2xx body is not JSON", async () => {
    stubFetch(new Response("<html>oops</html>", { status: 200 }));
    const error = await apiFetch("/api/x").catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 0, code: "invalid_response" });
  });

  it("uses the agent-service-v2 error envelope message and code", async () => {
    stubFetch(jsonResponse({ error: { code: "not_found", message: "No such thing" } }, 404));
    const error = await apiFetch("/api/v2/x").catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 404, message: "No such thing", code: "not_found" });
  });

  it("uses Texera's {message} field for non-2xx responses", async () => {
    stubFetch(jsonResponse({ message: "Workflow not owned" }, 403));
    const error = await apiFetch("/api/workflow/delete", { method: "POST" }).catch((e: unknown) => e);

    expect(error).toMatchObject({ status: 403, message: "Workflow not owned" });
    expect((error as ApiError).code).toBeUndefined();
  });

  it("falls back to the plain text of a non-JSON error body", async () => {
    stubFetch(new Response("upstream exploded", { status: 500 }));
    const error = await apiFetch("/api/x").catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 500, message: "upstream exploded" });
  });

  it("falls back to the status text when a JSON error body has no known message", async () => {
    stubFetch(new Response(JSON.stringify({ detail: "x" }), { status: 400, statusText: "Bad Request" }));
    const error = await apiFetch("/api/x").catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 400, message: "Bad Request" });
  });

  it("signs the user out and throws ApiError 401 on an unauthorized response", async () => {
    useSession.getState().signIn(token);
    stubFetch(jsonResponse({ message: "expired" }, 401));

    const error = await apiFetch("/api/x").catch((e: unknown) => e);

    expect(error).toMatchObject({ status: 401, message: "expired" });
    expect(useSession.getState().token).toBeNull();
  });

  it("does not sign out a newer session when a request from an older one gets 401", async () => {
    useSession.getState().signIn(token);
    let respond!: (r: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(r => (respond = r))),
    );

    const pending = apiFetch("/api/x").catch((e: unknown) => e);
    const newer = makeToken({ sub: "bob", userId: 2, exp: 4_000_000_000 });
    useSession.getState().signIn(newer);
    respond(jsonResponse({ message: "expired" }, 401));

    expect(await pending).toMatchObject({ status: 401 });
    expect(useSession.getState().token).toBe(newer);
  });

  it("does not sign out on other error statuses", async () => {
    useSession.getState().signIn(token);
    stubFetch(jsonResponse({ message: "forbidden" }, 403));

    await apiFetch("/api/x").catch(() => undefined);

    expect(useSession.getState().token).toBe(token);
  });

  it("wraps a network failure in ApiError status 0 network_error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))),
    );
    const error = await apiFetch("/api/x").catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 0, code: "network_error" });
  });

  it("rethrows the abort error when the caller aborted the request", async () => {
    const controller = new AbortController();
    const abortError = new DOMException("aborted", "AbortError");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(abortError)),
    );
    controller.abort();

    const error = await apiFetch("/api/x", { signal: controller.signal }).catch((e: unknown) => e);
    expect(error).toBe(abortError);
  });
});

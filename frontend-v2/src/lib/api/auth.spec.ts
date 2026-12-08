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

import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSession } from "../session";
import { jsonResponse } from "../test-utils";
import { ApiError } from "./client";
import { login } from "./auth";

describe("login", () => {
  beforeEach(() => {
    useSession.getState().signOut();
  });

  it("POSTs {username, password} to /api/auth/login and returns the access token", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ accessToken: "tok-123" }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(login("alice", "secret")).resolves.toBe("tok-123");

    const [path, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe("/api/auth/login");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ username: "alice", password: "secret" });
  });

  it("maps a 401 to ApiError 'Incorrect username or password'", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ message: "nope" }, 401)),
    );

    const error = await login("alice", "wrong").catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 401, message: "Incorrect username or password" });
  });

  it("rejects a 200 response without an accessToken as invalid_response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ token: "x" })),
    );

    const error = await login("alice", "secret").catch((e: unknown) => e);

    expect(error).toMatchObject({ status: 0, code: "invalid_response" });
  });

  it("passes other server errors through unchanged", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ message: "db down" }, 500)),
    );

    const error = await login("alice", "secret").catch((e: unknown) => e);

    expect(error).toMatchObject({ status: 500, message: "db down" });
  });
});

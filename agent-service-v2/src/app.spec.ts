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

import { describe, expect, it } from "vitest";
import { SignJWT } from "jose";
import { ErrorBodySchema, HealthResponseSchema, MeResponseSchema } from "@texera-v2/protocol";
import { createApp } from "./app";
import { fakeTexera } from "./collab/fixtures";
import { createMemoryChangeStore } from "./ledger/store";
import { createTestChat, makeUser, auth } from "./chat/testkit";

const extraDeps = () => ({
  texera: fakeTexera().client,
  ledgerStore: createMemoryChangeStore(),
  chat: createTestChat().chat,
});

const SECRET = "test-secret-0123456789abcdef";

async function tokenFor(claims: Record<string, unknown>) {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "HS256" })
    .setExpirationTime(Math.floor(Date.now() / 1000) + 3600)
    .sign(new TextEncoder().encode(SECRET));
}

function makeApp(dbUp: boolean) {
  return createApp({ checkDb: async () => dbUp, jwtSecret: SECRET, version: "9.9.9", ...extraDeps() });
}

describe("GET /api/v2/health", () => {
  it("reports db up when the check passes", async () => {
    const res = await makeApp(true).request("/api/v2/health");
    expect(res.status).toBe(200);
    expect(HealthResponseSchema.parse(await res.json())).toEqual({
      status: "ok",
      service: "agent-service-v2",
      version: "9.9.9",
      db: "up",
    });
  });

  it("reports db down when the check fails", async () => {
    const res = await makeApp(false).request("/api/v2/health");
    expect(res.status).toBe(200);
    expect(HealthResponseSchema.parse(await res.json()).db).toBe("down");
  });

  it("reports db down when the check throws", async () => {
    const app = createApp({
      checkDb: async () => {
        throw new Error("boom");
      },
      jwtSecret: SECRET,
      ...extraDeps(),
      version: "9.9.9",
    });
    const res = await app.request("/api/v2/health");
    expect(HealthResponseSchema.parse(await res.json()).db).toBe("down");
  });
});

describe("GET /api/v2/me", () => {
  it("returns 401 with an ErrorBody when there is no Authorization header", async () => {
    const res = await makeApp(true).request("/api/v2/me");
    expect(res.status).toBe(401);
    expect(ErrorBodySchema.parse(await res.json()).error.code).toBe("unauthorized");
  });

  it("returns 401 for a token signed with another secret", async () => {
    const token = await new SignJWT({ userId: 1, sub: "x" })
      .setProtectedHeader({ alg: "HS256" })
      .sign(new TextEncoder().encode("some-other-secret"));
    const res = await makeApp(true).request("/api/v2/me", { headers: { Authorization: `Bearer ${token}` } });
    expect(res.status).toBe(401);
    expect(ErrorBodySchema.parse(await res.json()).error.code).toBe("unauthorized");
  });

  it("returns 401 for a non-Bearer scheme", async () => {
    const token = await tokenFor({ userId: 1, sub: "x" });
    const res = await makeApp(true).request("/api/v2/me", { headers: { Authorization: `Basic ${token}` } });
    expect(res.status).toBe(401);
  });

  it("returns 200 and the user for a valid token", async () => {
    const token = await tokenFor({ userId: 42, sub: "dana", email: "dana@example.com", role: "ADMIN" });
    const res = await makeApp(true).request("/api/v2/me", { headers: { Authorization: `Bearer ${token}` } });
    expect(res.status).toBe(200);
    expect(MeResponseSchema.parse(await res.json())).toEqual({
      uid: 42,
      name: "dana",
      email: "dana@example.com",
      role: "ADMIN",
    });
  });
});

describe("unknown routes", () => {
  it("returns 404 with an ErrorBody", async () => {
    const res = await makeApp(true).request("/api/v2/nope");
    expect(res.status).toBe(404);
    expect(ErrorBodySchema.parse(await res.json()).error.code).toBe("not_found");
  });
});

describe("GET /api/v2/workflows/:wid/changes", () => {
  async function setup(texeraOpts: Parameters<typeof fakeTexera>[0] = {}) {
    const store = createMemoryChangeStore();
    const now = new Date("2026-12-08T10:00:00Z");
    for (const [wid, op] of [
      [7, "addOperator"],
      [7, "setProperties"],
      [8, "addLink"],
      [7, "moveOperator"],
    ] as const) {
      await store.insert({
        wid,
        authorKind: "user",
        authorUid: 1,
        authorName: "alice",
        op,
        entityId: "op-1",
        before: null,
        after: { v: 1 },
        createdAt: now,
        updatedAt: now,
      });
    }
    const texera = fakeTexera(texeraOpts);
    const app = createApp({
      checkDb: async () => true,
      jwtSecret: SECRET,
      version: "x",
      texera: texera.client,
      ledgerStore: store,
      chat: createTestChat().chat,
    });
    const token = await tokenFor({ userId: 1, sub: "alice", role: "REGULAR" });
    const get = (path: string, auth = true) =>
      app.request(path, { headers: auth ? { Authorization: `Bearer ${token}` } : {} });
    return { get, texera };
  }

  it("requires a login token", async () => {
    const { get } = await setup();
    expect((await get("/api/v2/workflows/7/changes", false)).status).toBe(401);
  });

  it("rejects a bad wid, since or limit with 400", async () => {
    const { get } = await setup();
    for (const path of [
      "/api/v2/workflows/0/changes",
      "/api/v2/workflows/abc/changes",
      "/api/v2/workflows/7/changes?since=-1",
      "/api/v2/workflows/7/changes?limit=0",
      "/api/v2/workflows/7/changes?limit=501",
    ]) {
      const res = await get(path);
      expect(res.status, path).toBe(400);
      expect(ErrorBodySchema.parse(await res.json()).error.code).toBe("bad_request");
    }
  });

  it("passes Texera's 403 through", async () => {
    const { get } = await setup({ denyStatus: 403 });
    const res = await get("/api/v2/workflows/7/changes");
    expect(res.status).toBe(403);
    expect(ErrorBodySchema.parse(await res.json()).error.code).toBe("forbidden");
  });

  it("lists only this workflow's changes in id order, honoring since and limit, after an access check", async () => {
    const { get, texera } = await setup();
    const all = (await (await get("/api/v2/workflows/7/changes")).json()) as { id: number; op: string }[];
    expect(all.map(c => c.op)).toEqual(["addOperator", "setProperties", "moveOperator"]);
    expect(texera.calls.get[0].wid).toBe(7);
    const page = (await (await get(`/api/v2/workflows/7/changes?since=${all[0].id}&limit=1`)).json()) as {
      op: string;
    }[];
    expect(page.map(c => c.op)).toEqual(["setProperties"]);
  });
});

describe("chat routes mounted on the app", () => {
  it("answers chat routes with 401 without a login token", async () => {
    const res = await makeApp(true).request("/api/v2/chats?wid=7");
    expect(res.status).toBe(401);
    expect(ErrorBodySchema.parse(await res.json()).error.code).toBe("unauthorized");
  });

  it("lists chats for a user with workflow access and creates general on first use", async () => {
    const chat = createTestChat({ grants: { 1: [7] } });
    const app = createApp({
      checkDb: async () => true,
      jwtSecret: SECRET,
      version: "x",
      texera: fakeTexera().client,
      ledgerStore: createMemoryChangeStore(),
      chat: chat.chat,
    });
    const { token } = await makeUser(1);
    const res = await app.request("/api/v2/chats?wid=7", { headers: auth(token) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { title: string }[];
    expect(body.map(c => c.title)).toEqual(["general"]);
  });

  it("answers 403 for a workflow the user cannot open", async () => {
    const chat = createTestChat({ grants: { 2: [7] } });
    const app = createApp({
      checkDb: async () => true,
      jwtSecret: SECRET,
      version: "x",
      texera: fakeTexera().client,
      ledgerStore: createMemoryChangeStore(),
      chat: chat.chat,
    });
    const { token } = await makeUser(1);
    const res = await app.request("/api/v2/chats?wid=7", { headers: auth(token) });
    expect(res.status).toBe(403);
    expect(ErrorBodySchema.parse(await res.json()).error.code).toBe("forbidden");
  });

  it("keeps unknown routes as 404 ErrorBody", async () => {
    const res = await makeApp(true).request("/api/v2/chats/nope/nothing");
    expect(res.status).toBe(404);
  });
});

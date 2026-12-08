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

const SECRET = "test-secret-0123456789abcdef";

async function tokenFor(claims: Record<string, unknown>) {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "HS256" })
    .setExpirationTime(Math.floor(Date.now() / 1000) + 3600)
    .sign(new TextEncoder().encode(SECRET));
}

function makeApp(dbUp: boolean) {
  return createApp({ checkDb: async () => dbUp, jwtSecret: SECRET, version: "9.9.9" });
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

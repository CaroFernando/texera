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
import { extractBearerToken, verifyToken } from "./jwt";

const SECRET = "test-secret-0123456789abcdef";
const key = new TextEncoder().encode(SECRET);
const nowSeconds = () => Math.floor(Date.now() / 1000);

function sign(claims: Record<string, unknown>, secret = SECRET, expSeconds = nowSeconds() + 3600) {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(expSeconds)
    .sign(new TextEncoder().encode(secret));
}

function unsignedToken(claims: Record<string, unknown>, alg: string) {
  const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${enc({ alg })}.${enc(claims)}.`;
}

describe("verifyToken", () => {
  it("returns the SessionUser for a valid token", async () => {
    const token = await sign({ userId: 7, sub: "alice", email: "alice@example.com", role: "ADMIN" });
    await expect(verifyToken(token, SECRET)).resolves.toEqual({
      uid: 7,
      name: "alice",
      email: "alice@example.com",
      role: "ADMIN",
    });
  });

  it("defaults email to '' and role to 'REGULAR' when absent", async () => {
    const token = await sign({ userId: 1, sub: "bob" });
    await expect(verifyToken(token, SECRET)).resolves.toEqual({ uid: 1, name: "bob", email: "", role: "REGULAR" });
  });

  it("accepts a token without exp", async () => {
    const token = await new SignJWT({ userId: 3, sub: "carol" }).setProtectedHeader({ alg: "HS256" }).sign(key);
    await expect(verifyToken(token, SECRET)).resolves.toMatchObject({ uid: 3 });
  });

  it("rejects a token signed with a different secret", async () => {
    const token = await sign({ userId: 7, sub: "alice" }, "another-secret-entirely");
    await expect(verifyToken(token, SECRET)).resolves.toBeUndefined();
  });

  it("rejects an expired token", async () => {
    const token = await sign({ userId: 7, sub: "alice" }, SECRET, nowSeconds() - 60);
    await expect(verifyToken(token, SECRET)).resolves.toBeUndefined();
  });

  it.each([
    ["missing", {}],
    ["fractional", { userId: 1.5 }],
    ["string", { userId: "7" }],
    ["null", { userId: null }],
  ])("rejects a userId that is %s", async (_label, extra) => {
    const token = await sign({ sub: "alice", ...extra });
    await expect(verifyToken(token, SECRET)).resolves.toBeUndefined();
  });

  it("rejects an unsigned alg:none token", async () => {
    const token = unsignedToken({ userId: 7, sub: "alice", exp: nowSeconds() + 3600 }, "none");
    await expect(verifyToken(token, SECRET)).resolves.toBeUndefined();
  });

  it("rejects a token whose algorithm is not HS256", async () => {
    const token = unsignedToken({ userId: 7, sub: "alice", exp: nowSeconds() + 3600 }, "HS512");
    await expect(verifyToken(token, SECRET)).resolves.toBeUndefined();
  });

  it("rejects garbage, empty and missing tokens", async () => {
    await expect(verifyToken("not-a-jwt", SECRET)).resolves.toBeUndefined();
    await expect(verifyToken("a.b.c", SECRET)).resolves.toBeUndefined();
    await expect(verifyToken("", SECRET)).resolves.toBeUndefined();
    await expect(verifyToken(undefined, SECRET)).resolves.toBeUndefined();
  });
});

describe("extractBearerToken", () => {
  it("extracts the token after 'Bearer '", () => {
    expect(extractBearerToken("Bearer abc.def.ghi")).toBe("abc.def.ghi");
  });

  it("accepts a lowercase scheme", () => {
    expect(extractBearerToken("bearer x")).toBe("x");
  });

  it("returns undefined for other schemes, a missing token, or no header", () => {
    expect(extractBearerToken("Basic x")).toBeUndefined();
    expect(extractBearerToken("Bearer")).toBeUndefined();
    expect(extractBearerToken("Bearer a b")).toBeUndefined();
    expect(extractBearerToken("")).toBeUndefined();
    expect(extractBearerToken(undefined)).toBeUndefined();
  });
});

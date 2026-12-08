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

import { beforeEach, describe, expect, it } from "vitest";
import { decodeToken, getToken, isTokenExpired, SESSION_STORAGE_KEY, useSession } from "./session";
import { makeToken } from "./test-utils";

const claims = {
  sub: "alice",
  userId: 42,
  email: "alice@example.com",
  role: "REGULAR",
  exp: 2_000_000_000,
};

describe("decodeToken", () => {
  it("reads uid, name, email, role and exp from a valid token", () => {
    expect(decodeToken(makeToken(claims))).toEqual({
      uid: 42,
      name: "alice",
      email: "alice@example.com",
      role: "REGULAR",
      exp: 2_000_000_000,
    });
  });

  it("returns null for malformed tokens", () => {
    expect(decodeToken("")).toBeNull();
    expect(decodeToken("only-one-segment")).toBeNull();
    expect(decodeToken("a.b")).toBeNull();
    expect(decodeToken("a.!!!notbase64.c")).toBeNull();
    expect(decodeToken("a.bm90LWpzb24.c")).toBeNull(); // "not-json"
  });

  it("returns null when userId is missing, fractional or not a number", () => {
    expect(decodeToken(makeToken({ ...claims, userId: undefined }))).toBeNull();
    expect(decodeToken(makeToken({ ...claims, userId: 4.5 }))).toBeNull();
    expect(decodeToken(makeToken({ ...claims, userId: "42" }))).toBeNull();
  });

  it("defaults missing string claims to empty strings and missing exp to null", () => {
    expect(decodeToken(makeToken({ userId: 7 }))).toEqual({
      uid: 7,
      name: "",
      email: "",
      role: "",
      exp: null,
    });
  });

  it("decodes non-ASCII claims as UTF-8", () => {
    expect(decodeToken(makeToken({ ...claims, sub: "Zoë" }))?.name).toBe("Zoë");
  });
});

describe("isTokenExpired", () => {
  const exp = 1_000; // seconds

  it("is false before exp and true at or after exp", () => {
    const token = makeToken({ userId: 1, exp });
    expect(isTokenExpired(token, 999_999)).toBe(false);
    expect(isTokenExpired(token, 1_000_000)).toBe(true);
    expect(isTokenExpired(token, 1_000_001)).toBe(true);
  });

  it("never expires a token without exp", () => {
    expect(isTokenExpired(makeToken({ userId: 1 }), Number.MAX_SAFE_INTEGER)).toBe(false);
  });

  it("treats a malformed token as expired", () => {
    expect(isTokenExpired("garbage", 0)).toBe(true);
  });
});

describe("useSession", () => {
  beforeEach(() => {
    useSession.getState().signOut();
  });

  it("signIn stores the token and user, and persists them under tx2.session", () => {
    const token = makeToken(claims);
    useSession.getState().signIn(token);

    expect(useSession.getState().token).toBe(token);
    expect(useSession.getState().user).toEqual({
      uid: 42,
      name: "alice",
      email: "alice@example.com",
      role: "REGULAR",
    });
    expect(getToken()).toBe(token);

    const persisted = JSON.parse(localStorage.getItem(SESSION_STORAGE_KEY) ?? "null");
    expect(persisted.state.token).toBe(token);
    expect(persisted.state.user.uid).toBe(42);
  });

  it("signIn with a bad token throws and stores nothing", () => {
    expect(() => useSession.getState().signIn("not-a-token")).toThrow(Error);
    expect(useSession.getState().token).toBeNull();
    expect(useSession.getState().user).toBeNull();
    expect(JSON.parse(localStorage.getItem(SESSION_STORAGE_KEY) ?? "null").state.token).toBeNull();
  });

  it("signIn with a token lacking an integer userId throws and keeps the previous session", () => {
    const good = makeToken(claims);
    useSession.getState().signIn(good);
    expect(() => useSession.getState().signIn(makeToken({ sub: "bob" }))).toThrow(Error);
    expect(useSession.getState().token).toBe(good);
  });

  it("signOut clears token, user and the persisted value", () => {
    useSession.getState().signIn(makeToken(claims));
    useSession.getState().signOut();

    expect(getToken()).toBeNull();
    expect(useSession.getState().user).toBeNull();
    expect(JSON.parse(localStorage.getItem(SESSION_STORAGE_KEY) ?? "null").state.token).toBeNull();
  });

  it("rehydrate drops an expired stored token", async () => {
    const expired = makeToken({ ...claims, exp: 1 });
    localStorage.setItem(
      SESSION_STORAGE_KEY,
      JSON.stringify({ state: { token: expired, user: { uid: 42 } }, version: 0 }),
    );

    await useSession.persist.rehydrate();

    expect(useSession.getState().token).toBeNull();
    expect(useSession.getState().user).toBeNull();
  });

  it("rehydrate keeps an unexpired stored token and rebuilds the user from it", async () => {
    const live = makeToken({ ...claims, exp: 4_000_000_000 });
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({ state: { token: live, user: null }, version: 0 }));

    await useSession.persist.rehydrate();

    expect(useSession.getState().token).toBe(live);
    expect(useSession.getState().user?.uid).toBe(42);
  });

  it("rehydrate drops a stored value that is not a valid token", async () => {
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({ state: { token: 12345 }, version: 0 }));

    await useSession.persist.rehydrate();

    expect(useSession.getState().token).toBeNull();
  });
});

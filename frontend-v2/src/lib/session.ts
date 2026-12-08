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

import type { SessionUser } from "@texera-v2/protocol";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

export const SESSION_STORAGE_KEY = "tx2.session";

export type DecodedToken = SessionUser & { exp: number | null };

function decodeBase64Url(segment: string): string {
  const base64 = segment.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded); // throws on characters outside the base64 alphabet
  const bytes = Uint8Array.from(binary, ch => ch.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/**
 * Reads the claims of a Texera JWT WITHOUT verifying the signature; the server verifies it.
 * Returns null for malformed tokens or when the `userId` claim is not an integer.
 */
export function decodeToken(token: string): DecodedToken | null {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1]) return null;

  let claims: unknown;
  try {
    claims = JSON.parse(decodeBase64Url(parts[1]));
  } catch {
    return null;
  }
  if (typeof claims !== "object" || claims === null || Array.isArray(claims)) return null;

  const c = claims as Record<string, unknown>;
  if (typeof c.userId !== "number" || !Number.isInteger(c.userId)) return null;

  return {
    uid: c.userId,
    name: asString(c.sub),
    email: asString(c.email),
    role: asString(c.role),
    exp: typeof c.exp === "number" && Number.isFinite(c.exp) ? c.exp : null,
  };
}

/**
 * True when the token's `exp` (seconds) has passed. A token without `exp` never expires here.
 * A malformed token is treated as expired, because it cannot be used.
 */
export function isTokenExpired(token: string, nowMs: number = Date.now()): boolean {
  const claims = decodeToken(token);
  if (!claims) return true;
  if (claims.exp === null) return false;
  return claims.exp * 1000 <= nowMs;
}

export interface SessionState {
  token: string | null;
  user: SessionUser | null;
  signIn(token: string): void;
  signOut(): void;
}

export const useSession = create<SessionState>()(
  persist(
    set => ({
      token: null,
      user: null,
      signIn: token => {
        const claims = decodeToken(token);
        if (!claims) {
          throw new Error("Session token is malformed or does not name a user");
        }
        set({
          token,
          user: { uid: claims.uid, name: claims.name, email: claims.email, role: claims.role },
        });
      },
      signOut: () => set({ token: null, user: null }),
    }),
    {
      name: SESSION_STORAGE_KEY,
      storage: createJSONStorage(() => localStorage),
      partialize: state => ({ token: state.token, user: state.user }),
      // Runs on rehydrate: an expired or unreadable stored token is dropped, never restored.
      merge: (persisted, current) => {
        const stored = persisted as { token?: unknown } | null | undefined;
        const token = typeof stored?.token === "string" && !isTokenExpired(stored.token) ? stored.token : null;
        if (token === null) return { ...current, token: null, user: null };
        const claims = decodeToken(token);
        const user = claims ? { uid: claims.uid, name: claims.name, email: claims.email, role: claims.role } : null;
        return { ...current, token, user };
      },
    },
  ),
);

/** Non-hook accessor for the API client. */
export function getToken(): string | null {
  return useSession.getState().token;
}

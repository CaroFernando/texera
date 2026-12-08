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

/** Test-only helpers. Not imported by application code. */

function base64UrlEncode(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const binary = Array.from(bytes, b => String.fromCharCode(b)).join("");
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Builds an unsigned JWT-shaped token (header.payload.signature) from claims. */
export function makeToken(claims: Record<string, unknown>): string {
  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  return `${header}.${base64UrlEncode(JSON.stringify(claims))}.signature`;
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** A Texera DashboardWorkflow row as /api/workflow/list returns it. */
export function dashboardRow(wid: number, name: string, lastModifiedTime: number | null = null) {
  return {
    isOwner: true,
    accessLevel: "WRITE",
    ownerName: "alice",
    ownerId: 1,
    coverImage: null,
    hasUnpublishedChanges: false,
    workflow: {
      wid,
      name,
      description: null,
      creationTime: 1_000,
      lastModifiedTime,
    },
  };
}

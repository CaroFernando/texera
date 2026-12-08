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

import { jwtVerify } from "jose";
import type { SessionUser } from "@texera-v2/protocol";

/**
 * Verifies a Texera login token (HS256, signed with the dashboard service's secret) and
 * returns the user it names, or undefined on any failure (bad signature, expired, wrong
 * algorithm, malformed, missing or non-integer userId).
 */
export async function verifyToken(token: string | undefined, secret: string): Promise<SessionUser | undefined> {
  if (!token) return undefined;
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(secret), { algorithms: ["HS256"] });
    const uid = payload.userId;
    if (typeof uid !== "number" || !Number.isInteger(uid)) return undefined;
    return {
      uid,
      name: typeof payload.sub === "string" ? payload.sub : "",
      email: typeof payload.email === "string" ? payload.email : "",
      role: typeof payload.role === "string" ? payload.role : "REGULAR",
    };
  } catch {
    return undefined;
  }
}

/** Returns the token from an `Authorization: Bearer <token>` header (scheme is case-insensitive). */
export function extractBearerToken(header: string | undefined): string | undefined {
  if (!header) return undefined;
  return /^bearer\s+(\S+)$/i.exec(header.trim())?.[1];
}

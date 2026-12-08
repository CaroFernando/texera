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

import { createMiddleware } from "hono/factory";
import type { ErrorBody, SessionUser } from "@texera-v2/protocol";
import { extractBearerToken, verifyToken } from "./jwt";

/** Hono context variables set by the auth middleware. */
export type AuthVariables = {
  user: SessionUser;
};

/** Rejects requests without a valid Texera bearer token (401); otherwise sets `c.get("user")`. */
export function requireUser(secret: string) {
  return createMiddleware<{ Variables: AuthVariables }>(async (c, next) => {
    const user = await verifyToken(extractBearerToken(c.req.header("Authorization")), secret);
    if (!user) {
      return c.json<ErrorBody>(
        { error: { code: "unauthorized", message: "A valid Texera login token is required" } },
        401,
      );
    }
    c.set("user", user);
    await next();
  });
}

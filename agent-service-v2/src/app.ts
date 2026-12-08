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

import { Hono } from "hono";
import type { ErrorBody, HealthResponse } from "@texera-v2/protocol";
import { requireUser, type AuthVariables } from "./auth/middleware";
import { logger } from "./logger";

export type AppDeps = {
  checkDb: () => Promise<boolean>;
  jwtSecret: string;
  version: string;
};

export function createApp(deps: AppDeps) {
  const app = new Hono<{ Variables: AuthVariables }>();

  app.get("/api/v2/health", async c => {
    let dbUp = false;
    try {
      dbUp = await deps.checkDb();
    } catch {
      dbUp = false;
    }
    const body: HealthResponse = {
      status: "ok",
      service: "agent-service-v2",
      version: deps.version,
      db: dbUp ? "up" : "down",
    };
    return c.json(body, 200);
  });

  app.get("/api/v2/me", requireUser(deps.jwtSecret), c => c.json(c.get("user"), 200));

  app.notFound(c =>
    c.json<ErrorBody>({ error: { code: "not_found", message: `No route for ${c.req.method} ${c.req.path}` } }, 404),
  );

  app.onError((err, c) => {
    logger.error({ err, method: c.req.method, path: c.req.path }, "unhandled request error");
    return c.json<ErrorBody>({ error: { code: "internal", message: "Internal server error" } }, 500);
  });

  return app;
}

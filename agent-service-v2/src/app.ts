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

import { Hono, type Context } from "hono";
import type { ChangeEventDto, ErrorBody, HealthResponse } from "@texera-v2/protocol";
import { extractBearerToken } from "./auth/jwt";
import { requireUser, type AuthVariables } from "./auth/middleware";
import { logger } from "./logger";
import { TexeraError, type TexeraClient } from "./texera/client";
import type { ChangeStore } from "./ledger/store";
import { chatRoutes, type ChatRouteDeps } from "./chat/routes";

export type AppDeps = {
  checkDb: () => Promise<boolean>;
  jwtSecret: string;
  version: string;
  texera: TexeraClient;
  ledgerStore: ChangeStore;
  chat: ChatRouteDeps;
};

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;

function badRequest(c: Context, message: string) {
  return c.json<ErrorBody>({ error: { code: "bad_request", message } }, 400);
}

/** Parses a non-negative integer query value; undefined means "not given". */
function parseIntParam(raw: string | undefined, fallback: number): number | null {
  if (raw === undefined) return fallback;
  return /^\d+$/.test(raw) ? Number(raw) : null;
}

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

  app.get("/api/v2/workflows/:wid/changes", requireUser(deps.jwtSecret), async c => {
    const widRaw = c.req.param("wid");
    const wid = /^[1-9]\d*$/.test(widRaw) ? Number(widRaw) : null;
    if (wid === null) return badRequest(c, "wid must be a positive integer");

    const since = parseIntParam(c.req.query("since"), 0);
    if (since === null) return badRequest(c, "since must be a non-negative integer");
    const limit = parseIntParam(c.req.query("limit"), DEFAULT_LIMIT);
    if (limit === null || limit < 1 || limit > MAX_LIMIT) {
      return badRequest(c, `limit must be an integer from 1 to ${MAX_LIMIT}`);
    }

    const token = extractBearerToken(c.req.header("Authorization")) ?? "";
    try {
      await deps.texera.getWorkflow(wid, token);
    } catch (err) {
      if (err instanceof TexeraError) {
        const status = [401, 403, 404].includes(err.status) ? err.status : 502;
        const code =
          status === 401
            ? "unauthorized"
            : status === 403
              ? "forbidden"
              : status === 404
                ? "not_found"
                : "upstream_error";
        return c.json<ErrorBody>({ error: { code, message: err.message } }, status as 401 | 403 | 404 | 502);
      }
      throw err;
    }

    const changes: ChangeEventDto[] = await deps.ledgerStore.list(wid, since, limit);
    return c.json(changes, 200);
  });

  app.route("/", chatRoutes(deps.chat));

  app.notFound(c =>
    c.json<ErrorBody>({ error: { code: "not_found", message: `No route for ${c.req.method} ${c.req.path}` } }, 404),
  );

  app.onError((err, c) => {
    logger.error({ err, method: c.req.method, path: c.req.path }, "unhandled request error");
    return c.json<ErrorBody>({ error: { code: "internal", message: "Internal server error" } }, 500);
  });

  return app;
}

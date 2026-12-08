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

import { readFileSync } from "node:fs";
import { serve } from "@hono/node-server";
import { createApp } from "./app";
import { env } from "./config/env";
import { checkDb, createDb } from "./db/client";
import { runMigrations } from "./db/migrate";
import { logger } from "./logger";

const VERSION: string = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

async function main() {
  const { sql } = createDb(env.DATABASE_URL);

  if (env.RUN_MIGRATIONS) {
    try {
      await runMigrations(env.DATABASE_URL);
      logger.info("database migrations applied");
    } catch (err) {
      logger.error({ err }, "database migrations failed; starting anyway (health will report db down if unreachable)");
    }
  }

  const app = createApp({
    checkDb: () => checkDb(sql),
    jwtSecret: env.AUTH_JWT_SECRET,
    version: VERSION,
  });

  const server = serve({ fetch: app.fetch, port: env.PORT }, info => {
    logger.info({ url: `http://localhost:${info.port}/api/v2/health` }, "agent-service-v2 listening");
  });

  let shuttingDown = false;
  const shutdown = (signal: NodeJS.Signals) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, "shutting down");
    server.close(() => {
      void sql.end({ timeout: 5 }).finally(() => process.exit(0));
    });
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch(err => {
  logger.fatal({ err }, "agent-service-v2 failed to start");
  process.exit(1);
});

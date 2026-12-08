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

import type { Server as HttpServer } from "node:http";
import { readFileSync } from "node:fs";
import { serve } from "@hono/node-server";
import { createApp } from "./app";
import { createAccessChecker } from "./chat/access";
import { createDrizzleChatRepo } from "./chat/repo";
import { createChatService } from "./chat/service";
import { createUserLookup, listMembers } from "./chat/members";
import { createEventHub } from "./events/hub";
import { startEvents } from "./events/socket";
import { startCollab } from "./collab/attach";
import { createDrizzleDocStore } from "./collab/doc-store";
import { createCollabServer } from "./collab/server";
import { env } from "./config/env";
import { checkDb, createDb } from "./db/client";
import { runMigrations } from "./db/migrate";
import { createLedger } from "./ledger/service";
import { createDrizzleChangeStore } from "./ledger/store";
import { logger } from "./logger";
import { createTexeraClient } from "./texera/client";

const VERSION: string = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

async function main() {
  const { db, sql } = createDb(env.DATABASE_URL);

  if (env.RUN_MIGRATIONS) {
    try {
      await runMigrations(env.DATABASE_URL);
      logger.info("database migrations applied");
    } catch (err) {
      logger.error({ err }, "database migrations failed; starting anyway (health will report db down if unreachable)");
    }
  }

  const texera = createTexeraClient(env.TEXERA_DASHBOARD_SERVICE_ENDPOINT);
  const ledgerStore = createDrizzleChangeStore(db);
  const collab = createCollabServer({
    texera,
    docStore: createDrizzleDocStore(db),
    ledger: createLedger(ledgerStore),
    jwtSecret: env.AUTH_JWT_SECRET,
    logger,
  });

  const chatHub = createEventHub();
  const chatService = createChatService({
    repo: createDrizzleChatRepo(db),
    access: createAccessChecker(texera),
    hub: chatHub,
  });
  const lookupUsers = createUserLookup(sql);

  const app = createApp({
    checkDb: () => checkDb(sql),
    jwtSecret: env.AUTH_JWT_SECRET,
    version: VERSION,
    texera,
    ledgerStore,
    chat: {
      jwtSecret: env.AUTH_JWT_SECRET,
      service: chatService,
      listMembers: (wid, token) => listMembers(texera, wid, token, lookupUsers),
    },
  });

  const server = serve({ fetch: app.fetch, port: env.PORT }, info => {
    logger.info({ url: `http://localhost:${info.port}/api/v2/health` }, "agent-service-v2 listening");
  });
  const collabAttachment = startCollab(server as HttpServer, collab.hocuspocus);
  const eventsAttachment = startEvents(server as HttpServer, {
    hub: chatHub,
    jwtSecret: env.AUTH_JWT_SECRET,
    authorizeTopic: (user, token, topic) => chatService.authorizeTopic(user, token, topic),
    logger,
  });

  let shuttingDown = false;
  const shutdown = (signal: NodeJS.Signals) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, "shutting down");
    void Promise.all([collabAttachment.close(), eventsAttachment.close()]).then(() => {
      server.close(() => {
        void sql.end({ timeout: 5 }).finally(() => process.exit(0));
      });
    });
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch(err => {
  logger.fatal({ err }, "agent-service-v2 failed to start");
  process.exit(1);
});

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

import { fileURLToPath, pathToFileURL } from "node:url";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { createDb, type createDb as CreateDb } from "./client";
import { agentProfile, v2Schema } from "./schema";
import { env } from "../config/env";
import { logger } from "../logger";

const MIGRATIONS_FOLDER = fileURLToPath(new URL("../../drizzle", import.meta.url));

type Db = ReturnType<typeof CreateDb>["db"];

/** Inserts the global `@texera` profile if it is not there yet. Safe to run repeatedly. */
export async function seedDefaults(db: Db): Promise<void> {
  await db
    .insert(agentProfile)
    .values({
      handle: "texera",
      displayName: "Texera",
      scope: "global",
      ownerUid: null,
      wid: null,
      model: "claude-haiku-4.5",
      toolPolicy: { read: true, edit: true, run: true, datasets: true, udf: "prefer-native" },
    })
    .onConflictDoNothing();
}

/** Applies pending migrations to the `texera_v2` schema, then seeds defaults. Opens and closes its own connection. */
export async function runMigrations(url: string): Promise<void> {
  const { db, sql } = createDb(url);
  try {
    await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER, migrationsSchema: v2Schema.schemaName });
    await seedDefaults(db);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

// `npm run db:migrate` runs this file directly: migrate DATABASE_URL and exit.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runMigrations(env.DATABASE_URL)
    .then(() => {
      logger.info("migrations applied and defaults seeded");
      process.exit(0);
    })
    .catch(err => {
      logger.error({ err }, "migration failed");
      process.exit(1);
    });
}

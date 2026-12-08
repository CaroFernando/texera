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

import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";

const CHECK_TIMEOUT_MS = 2000;

/** Creates a postgres.js client and a Drizzle instance on top of it. Connects lazily on first query. */
export function createDb(url: string) {
  const sql = postgres(url, { max: 10, onnotice: () => {} });
  const db = drizzle(sql);
  return { db, sql };
}

/** True when `select 1` succeeds within a short timeout. Never throws. */
export async function checkDb(sql: postgres.Sql): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<boolean>(resolve => {
    timer = setTimeout(() => resolve(false), CHECK_TIMEOUT_MS);
  });
  try {
    return await Promise.race([sql`select 1`.then(() => true).catch(() => false), timeout]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

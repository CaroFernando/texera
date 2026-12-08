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

import { sql } from "drizzle-orm";
import {
  bigserial,
  boolean,
  check,
  customType,
  index,
  integer,
  jsonb,
  pgSchema,
  real,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

/** All agent-service-v2 tables live in this Postgres schema, apart from Texera's own tables. */
export const v2Schema = pgSchema("texera_v2");

/** Which tools an agent profile may use. */
export type ToolPolicy = Record<string, unknown>;

/** Agent profiles: `@handle` personas (global, per user, or per workflow). M0 has no foreign keys to Texera tables. */
export const agentProfile = v2Schema.table(
  "agent_profile",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    handle: text("handle").notNull(),
    displayName: text("display_name").notNull(),
    scope: text("scope").notNull(),
    ownerUid: integer("owner_uid"),
    wid: integer("wid"),
    model: text("model").notNull(),
    instructions: text("instructions").notNull().default(""),
    toolPolicy: jsonb("tool_policy").$type<ToolPolicy>().notNull(),
    autonomyOverride: jsonb("autonomy_override"),
    temperature: real("temperature"),
    maxStepsPerTurn: integer("max_steps_per_turn").notNull().default(25),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  table => [
    check("agent_profile_scope_check", sql`${table.scope} in ('global', 'user', 'workflow')`),
    unique("agent_profile_scope_owner_wid_handle_key")
      .on(table.scope, table.ownerUid, table.wid, table.handle)
      .nullsNotDistinct(),
  ],
);

/** Postgres bytea as a Node Buffer / Uint8Array. */
const bytea = customType<{ data: Uint8Array; driverData: Buffer }>({
  dataType: () => "bytea",
  toDriver: value => Buffer.from(value),
  fromDriver: value => new Uint8Array(value),
});

/** Last Yjs state of a workflow room, plus the hash of the content it was persisted as (spec 02). */
export const workflowDoc = v2Schema.table("workflow_doc", {
  wid: integer("wid").primaryKey(),
  ystate: bytea("ystate").notNull(),
  contentHash: text("content_hash").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** One attributed edit to a workflow (spec 02 "Change ledger"). */
export const changeEvent = v2Schema.table(
  "change_event",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    wid: integer("wid").notNull(),
    authorKind: text("author_kind").notNull(), // "user" | "agent" | "system"
    authorUid: integer("author_uid"),
    authorName: text("author_name"),
    op: text("op").notNull(),
    entityId: text("entity_id"),
    before: jsonb("before"),
    after: jsonb("after"),
    rationale: text("rationale"),
    violatedLock: boolean("violated_lock").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  table => [index("change_event_wid_id_idx").on(table.wid, table.id)],
);

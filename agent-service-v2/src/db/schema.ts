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
  primaryKey,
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

/* ------------------------------------------------------------------ chat (M3) ------------------------------------------------------------------ */

export const chat = v2Schema.table("chat", {
  id: uuid("id").primaryKey().defaultRandom(),
  title: text("title").notNull(),
  createdBy: integer("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
});

/** N:N chat ↔ workflow (spec 03); v0 keeps exactly one row per chat. */
export const chatWorkflow = v2Schema.table(
  "chat_workflow",
  {
    chatId: uuid("chat_id")
      .notNull()
      .references(() => chat.id, { onDelete: "cascade" }),
    wid: integer("wid").notNull(),
    isPrimary: boolean("is_primary").notNull().default(true),
  },
  table => [primaryKey({ columns: [table.chatId, table.wid] }), index("chat_workflow_wid_idx").on(table.wid)],
);

export const message = v2Schema.table(
  "message",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    chatId: uuid("chat_id")
      .notNull()
      .references(() => chat.id, { onDelete: "cascade" }),
    clientMessageId: uuid("client_message_id"),
    authorKind: text("author_kind").notNull(), // "user" | "agent" | "system"
    authorUid: integer("author_uid"),
    authorName: text("author_name"),
    authorHandle: text("author_handle"),
    parts: jsonb("parts").notNull(),
    threadRootId: uuid("thread_root_id"),
    anchorOperatorId: text("anchor_operator_id"),
    anchorLabel: text("anchor_label"),
    alsoToChannel: boolean("also_to_channel").notNull().default(false),
    context: jsonb("context"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    editedAt: timestamp("edited_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  table => [
    index("message_chat_created_idx").on(table.chatId, table.createdAt),
    index("message_thread_root_idx").on(table.threadRootId),
    unique("message_chat_client_id_key").on(table.chatId, table.clientMessageId),
  ],
);

export const messageReaction = v2Schema.table(
  "message_reaction",
  {
    messageId: uuid("message_id")
      .notNull()
      .references(() => message.id, { onDelete: "cascade" }),
    uid: integer("uid").notNull(),
    emoji: text("emoji").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  table => [primaryKey({ columns: [table.messageId, table.uid, table.emoji] })],
);

/** Per-user read state for unread counts. */
export const chatMember = v2Schema.table(
  "chat_member",
  {
    chatId: uuid("chat_id")
      .notNull()
      .references(() => chat.id, { onDelete: "cascade" }),
    uid: integer("uid").notNull(),
    lastReadAt: timestamp("last_read_at", { withTimezone: true }).notNull().defaultNow(),
  },
  table => [primaryKey({ columns: [table.chatId, table.uid] })],
);

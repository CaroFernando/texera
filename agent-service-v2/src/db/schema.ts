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
  uniqueIndex,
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
  /** "group" | "private" (spec 11). */
  visibility: text("visibility").notNull().default("group"),
  /** The one human member of a private chat. */
  ownerUid: integer("owner_uid"),
  /** "<wid>:<ownerUid>" for private chats (several per user per workflow); null for group chats. */
  privateKey: text("private_key"),
  /** Private chats: the title is still the placeholder; the agent names the chat after its first reply. */
  autoTitle: boolean("auto_title").notNull().default(false),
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
    /** Agent replies: { turnId, status, steps, model?, error? } */
    agentMeta: jsonb("agent_meta"),
    /** Shared from a private chat: { byUid, byName, agentName } (spec 11). */
    shared: jsonb("shared"),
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

/* ------------------------------------------------------------------ agent (M4) ------------------------------------------------------------------ */

/** One agent invocation (spec 04 "Turn lifecycle"). */
export const agentTurn = v2Schema.table(
  "agent_turn",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    chatId: uuid("chat_id")
      .notNull()
      .references(() => chat.id, { onDelete: "cascade" }),
    wid: integer("wid").notNull(),
    agentHandle: text("agent_handle").notNull(),
    triggerMessageId: uuid("trigger_message_id"),
    replyMessageId: uuid("reply_message_id"),
    invokedByUid: integer("invoked_by_uid").notNull(),
    status: text("status").notNull(),
    model: text("model").notNull(),
    usage: jsonb("usage"),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
  },
  table => [index("agent_turn_chat_idx").on(table.chatId, table.createdAt)],
);

/** Rolling summary of older chat messages, so long chats fit the model context (spec 04 "Compaction"). */
export const chatSummary = v2Schema.table(
  "chat_summary",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    chatId: uuid("chat_id")
      .notNull()
      .references(() => chat.id, { onDelete: "cascade" }),
    coversThroughCreatedAt: timestamp("covers_through_created_at", { withTimezone: true }).notNull(),
    coversThroughId: uuid("covers_through_id").notNull(),
    text: text("text").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  table => [index("chat_summary_chat_idx").on(table.chatId, table.createdAt)],
);

/** Last change_event an agent has seen in a chat ("what changed since I last looked"). */
export const agentLastSeen = v2Schema.table(
  "agent_last_seen",
  {
    chatId: uuid("chat_id")
      .notNull()
      .references(() => chat.id, { onDelete: "cascade" }),
    agentHandle: text("agent_handle").notNull(),
    lastChangeEventId: integer("last_change_event_id").notNull(),
  },
  table => [primaryKey({ columns: [table.chatId, table.agentHandle] })],
);

/* ------------------------------------------------------------ proposals (M5) ------------------------------------------------------------ */

export const proposal = v2Schema.table(
  "proposal",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    wid: integer("wid").notNull(),
    number: integer("number").notNull(),
    chatId: uuid("chat_id")
      .notNull()
      .references(() => chat.id, { onDelete: "cascade" }),
    messageId: uuid("message_id"),
    turnId: uuid("turn_id").notNull(),
    agentHandle: text("agent_handle").notNull(),
    agentName: text("agent_name").notNull(),
    requestedByUid: integer("requested_by_uid").notNull(),
    requestedByName: text("requested_by_name").notNull(),
    title: text("title").notNull(),
    commands: jsonb("commands").notNull(),
    baseRevisions: jsonb("base_revisions").notNull(),
    /** Workflow content the commands were drafted against (for stale/lock computation). */
    draftContent: jsonb("draft_content"),
    /** Inverse commands computed at accept time (for revert), plus the hashes the accept produced. */
    revertCommands: jsonb("revert_commands"),
    appliedRevisions: jsonb("applied_revisions"),
    status: text("status").notNull(),
    mode: text("mode").notNull(),
    conflicts: jsonb("conflicts").notNull().default([]),
    /** ProposalOrigin: { chatVisibility, ownerName }; null = group chat. */
    origin: jsonb("origin"),
    decidedByUid: integer("decided_by_uid"),
    decidedByName: text("decided_by_name"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  table => [
    index("proposal_wid_idx").on(table.wid, table.createdAt),
    uniqueIndex("proposal_wid_number_uq").on(table.wid, table.number),
  ],
);

export const operatorLock = v2Schema.table(
  "operator_lock",
  {
    wid: integer("wid").notNull(),
    operatorId: text("operator_id").notNull(),
    holderKind: text("holder_kind").notNull(),
    holderId: text("holder_id").notNull(),
    agentName: text("agent_name").notNull(),
    acquiredAt: timestamp("acquired_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  table => [primaryKey({ columns: [table.wid, table.operatorId] })],
);

export const annotation = v2Schema.table(
  "annotation",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    wid: integer("wid").notNull(),
    operatorId: text("operator_id").notNull(),
    kind: text("kind").notNull(),
    text: text("text").notNull(),
    author: jsonb("author").notNull(),
    proposalId: uuid("proposal_id"),
    chatId: uuid("chat_id"),
    messageId: uuid("message_id"),
    status: text("status").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  table => [index("annotation_wid_idx").on(table.wid, table.status)],
);

export const workflowAgentSettings = v2Schema.table("workflow_agent_settings", {
  wid: integer("wid").primaryKey(),
  settings: jsonb("settings").notNull(),
  updatedByUid: integer("updated_by_uid"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/* ------------------------------------------------------------ agent runs (M2/M6) ------------------------------------------------------------ */

export const agentRun = v2Schema.table(
  "agent_run",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    wid: integer("wid").notNull(),
    number: integer("number").notNull(),
    chatId: uuid("chat_id")
      .notNull()
      .references(() => chat.id, { onDelete: "cascade" }),
    messageId: uuid("message_id"),
    /** Thread the follow-up report goes to (the reply's thread root, or the reply itself). */
    threadRootId: uuid("thread_root_id"),
    turnId: uuid("turn_id").notNull(),
    agentHandle: text("agent_handle").notNull(),
    agentName: text("agent_name").notNull(),
    requestedByUid: integer("requested_by_uid").notNull(),
    requestedByName: text("requested_by_name").notNull(),
    reason: text("reason").notNull(),
    cuid: integer("cuid").notNull(),
    targetOperatorIds: jsonb("target_operator_ids").notNull().default([]),
    /** Logical plan sent to the engine (built when the run was requested). */
    logicalPlan: jsonb("logical_plan").notNull(),
    status: text("status").notNull(),
    /** Per-operator summary (RunOperatorSummary) once ended. */
    operators: jsonb("operators").notNull().default({}),
    /** Truncated result rows per operator, from the sync endpoint (for the results panel and the report). */
    results: jsonb("results"),
    errors: jsonb("errors").notNull().default([]),
    decidedByUid: integer("decided_by_uid"),
    decidedByName: text("decided_by_name"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
  },
  table => [
    index("agent_run_wid_idx").on(table.wid, table.createdAt),
    uniqueIndex("agent_run_wid_number_uq").on(table.wid, table.number),
  ],
);

/* ------------------------------------------------------------ attachments ------------------------------------------------------------ */

/** Images in chat messages (pasted by people or rendered by the agent). */
export const attachment = v2Schema.table(
  "attachment",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    chatId: uuid("chat_id")
      .notNull()
      .references(() => chat.id, { onDelete: "cascade" }),
    mediaType: text("media_type").notNull(),
    size: integer("size").notNull(),
    name: text("name"),
    width: integer("width"),
    height: integer("height"),
    bytes: bytea("bytes").notNull(),
    /** uid of the uploader, or null for agent-rendered images. */
    createdByUid: integer("created_by_uid"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  table => [index("attachment_chat_idx").on(table.chatId)],
);

/* ------------------------------------------------------------ follow-ups (P3) ------------------------------------------------------------ */

/** Turns the agent scheduled for itself. The requester's token is kept in memory only, never here. */
export const followUp = v2Schema.table(
  "follow_up",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    chatId: uuid("chat_id")
      .notNull()
      .references(() => chat.id, { onDelete: "cascade" }),
    wid: integer("wid").notNull(),
    threadRootId: uuid("thread_root_id"),
    messageId: uuid("message_id"),
    sourceTurnId: uuid("source_turn_id"),
    note: text("note").notNull(),
    dueAt: timestamp("due_at", { withTimezone: true }).notNull(),
    status: text("status").notNull(),
    requestedByUid: integer("requested_by_uid").notNull(),
    requestedByName: text("requested_by_name").notNull(),
    agentHandle: text("agent_handle").notNull(),
    agentName: text("agent_name").notNull(),
    detail: text("detail"),
    turnId: uuid("turn_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  table => [
    index("follow_up_chat_idx").on(table.chatId, table.createdAt),
    index("follow_up_status_idx").on(table.status),
  ],
);

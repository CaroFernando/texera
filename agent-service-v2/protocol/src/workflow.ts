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

import { z } from "zod";
import type { CommentBox, OperatorLink, OperatorPredicate, Point } from "./graph";

/** Mirrors frontend/src/app/common/type/workflow.ts (ExecutionMode, WorkflowSettings). */
export const ExecutionModeSchema = z.enum(["PIPELINED", "MATERIALIZED"]);
export type ExecutionMode = z.infer<typeof ExecutionModeSchema>;

export interface WorkflowSettings {
  dataTransferBatchSize: number;
  executionMode: ExecutionMode;
}

/** The persisted workflow content (a JSON string in the `content` column). */
export interface WorkflowContent {
  operators: OperatorPredicate[];
  operatorPositions: Record<string, Point>;
  links: OperatorLink[];
  commentBoxes: CommentBox[];
  settings: WorkflowSettings;
  /** Form View definition; opaque to v2, preserved as-is. */
  formBinding?: unknown;
}

export const DEFAULT_WORKFLOW_NAME = "Untitled workflow";

export const EMPTY_WORKFLOW_CONTENT: WorkflowContent = {
  operators: [],
  operatorPositions: {},
  links: [],
  commentBoxes: [],
  settings: { dataTransferBatchSize: 400, executionMode: "PIPELINED" },
};

/** Jackson serializes java.sql.Timestamp as epoch millis; accept ISO strings too. */
const TimestampSchema = z.union([z.number(), z.string()]);

/** Texera `DashboardWorkflow` (WorkflowResource.scala), returned by /api/workflow/list and /create. */
export const DashboardWorkflowSchema = z.object({
  isOwner: z.boolean(),
  accessLevel: z.string(),
  ownerName: z.string().nullable(),
  ownerId: z.number().int().nullable().optional(),
  coverImage: z.string().nullable().optional(),
  hasUnpublishedChanges: z.boolean().optional(),
  workflow: z
    .object({
      wid: z.number().int(),
      name: z.string().nullable(),
      description: z.string().nullable().optional(),
      creationTime: TimestampSchema.nullable().optional(),
      lastModifiedTime: TimestampSchema.nullable().optional(),
    })
    .passthrough(),
});
export type DashboardWorkflow = z.infer<typeof DashboardWorkflowSchema>;

/** What frontend-v2 lists. */
export interface WorkflowSummary {
  wid: number;
  name: string;
  description: string;
  ownerName: string;
  isOwner: boolean;
  accessLevel: string;
  /** epoch millis, or null when the backend sent none */
  createdAt: number | null;
  lastModifiedAt: number | null;
}

export function toEpochMillis(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

export function toWorkflowSummary(d: DashboardWorkflow): WorkflowSummary {
  return {
    wid: d.workflow.wid,
    name: d.workflow.name?.trim() ? d.workflow.name : DEFAULT_WORKFLOW_NAME,
    description: d.workflow.description ?? "",
    ownerName: d.ownerName ?? "",
    isOwner: d.isOwner,
    accessLevel: d.accessLevel,
    createdAt: toEpochMillis(d.workflow.creationTime),
    lastModifiedAt: toEpochMillis(d.workflow.lastModifiedTime),
  };
}

/** Texera POST /api/workflow/delete body. */
export interface DeleteWorkflowsRequest {
  wids: number[];
}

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

import {
  DEFAULT_WORKFLOW_NAME,
  DashboardWorkflowSchema,
  EMPTY_WORKFLOW_CONTENT,
  type DashboardWorkflow,
  type DeleteWorkflowsRequest,
  type WorkflowSummary,
  toWorkflowSummary,
} from "@texera-v2/protocol";
import { z } from "zod";
import { apiFetch } from "./client";

/** Most recently modified first; workflows without a timestamp sort last. */
function byLastModifiedDesc(a: WorkflowSummary, b: WorkflowSummary): number {
  const x = a.lastModifiedAt;
  const y = b.lastModifiedAt;
  if (x === y) return 0;
  if (x === null) return 1;
  if (y === null) return -1;
  return y - x;
}

export async function listWorkflows(): Promise<WorkflowSummary[]> {
  const rows = await apiFetch<DashboardWorkflow[]>("/api/workflow/list", {
    schema: z.array(DashboardWorkflowSchema),
  });
  return rows.map(toWorkflowSummary).sort(byLastModifiedDesc);
}

export async function createWorkflow(name?: string): Promise<WorkflowSummary> {
  const trimmed = name?.trim() ?? "";
  const created = await apiFetch<DashboardWorkflow>("/api/workflow/create", {
    method: "POST",
    body: {
      name: trimmed.length > 0 ? trimmed : DEFAULT_WORKFLOW_NAME,
      content: JSON.stringify(EMPTY_WORKFLOW_CONTENT),
    },
    schema: DashboardWorkflowSchema,
  });
  return toWorkflowSummary(created);
}

/** Owner-only; the backend answers 403 for anyone else. */
export async function deleteWorkflow(wid: number): Promise<void> {
  const body: DeleteWorkflowsRequest = { wids: [wid] };
  await apiFetch<void>("/api/workflow/delete", { method: "POST", body });
}

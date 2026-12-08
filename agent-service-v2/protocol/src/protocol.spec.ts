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

import { describe, expect, it } from "vitest";
import {
  DashboardWorkflowSchema,
  DEFAULT_WORKFLOW_NAME,
  HealthResponseSchema,
  SessionUserSchema,
  TokenResponseSchema,
  toEpochMillis,
  toWorkflowSummary,
} from "./index";

const dashboard = {
  isOwner: true,
  accessLevel: "WRITE",
  ownerName: "Ana Ruiz",
  ownerId: 7,
  coverImage: null,
  workflow: {
    wid: 12,
    name: "Student performance",
    description: null,
    creationTime: 1700000000000,
    lastModifiedTime: "2026-12-01T10:00:00Z",
    content: "{}",
  },
};

describe("DashboardWorkflowSchema / toWorkflowSummary", () => {
  it("parses a Texera DashboardWorkflow and keeps unknown workflow fields", () => {
    const parsed = DashboardWorkflowSchema.parse(dashboard);
    expect(parsed.workflow).toHaveProperty("content", "{}");
  });

  it("maps to a summary with epoch-millis dates", () => {
    const s = toWorkflowSummary(DashboardWorkflowSchema.parse(dashboard));
    expect(s).toEqual({
      wid: 12,
      name: "Student performance",
      description: "",
      ownerName: "Ana Ruiz",
      isOwner: true,
      accessLevel: "WRITE",
      createdAt: 1700000000000,
      lastModifiedAt: Date.parse("2026-12-01T10:00:00Z"),
    });
  });

  it("names unnamed workflows like the Angular app does", () => {
    const s = toWorkflowSummary(DashboardWorkflowSchema.parse({ ...dashboard, workflow: { wid: 1, name: "  " } }));
    expect(s.name).toBe(DEFAULT_WORKFLOW_NAME);
    expect(s.createdAt).toBeNull();
  });

  it("rejects a workflow without an integer wid", () => {
    expect(DashboardWorkflowSchema.safeParse({ ...dashboard, workflow: { wid: "x" } }).success).toBe(false);
  });
});

describe("toEpochMillis", () => {
  it("handles numbers, ISO strings, junk and nulls", () => {
    expect(toEpochMillis(5)).toBe(5);
    expect(toEpochMillis("1970-01-01T00:00:01Z")).toBe(1000);
    expect(toEpochMillis("not a date")).toBeNull();
    expect(toEpochMillis(Number.NaN)).toBeNull();
    expect(toEpochMillis(null)).toBeNull();
    expect(toEpochMillis(undefined)).toBeNull();
  });
});

describe("api schemas", () => {
  it("validates health and session payloads", () => {
    expect(
      HealthResponseSchema.safeParse({ status: "ok", service: "agent-service-v2", version: "0.1.0", db: "up" }).success,
    ).toBe(true);
    expect(
      HealthResponseSchema.safeParse({ status: "ok", service: "agent-service-v2", version: "0.1.0", db: "maybe" })
        .success,
    ).toBe(false);
    expect(SessionUserSchema.safeParse({ uid: 1.5, name: "a", email: "", role: "REGULAR" }).success).toBe(false);
    expect(TokenResponseSchema.safeParse({ accessToken: "" }).success).toBe(false);
  });
});

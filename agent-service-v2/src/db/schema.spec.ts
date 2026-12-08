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
import { getTableConfig } from "drizzle-orm/pg-core";
import { agentProfile } from "./schema";

describe("agent_profile table", () => {
  const config = getTableConfig(agentProfile);

  it("lives in the texera_v2 schema", () => {
    expect(config.name).toBe("agent_profile");
    expect(config.schema).toBe("texera_v2");
  });

  it("has the expected columns", () => {
    const names = config.columns.map(c => c.name).sort();
    expect(names).toEqual(
      [
        "autonomy_override",
        "created_at",
        "display_name",
        "handle",
        "id",
        "instructions",
        "max_steps_per_turn",
        "model",
        "owner_uid",
        "scope",
        "temperature",
        "tool_policy",
        "updated_at",
        "wid",
      ].sort(),
    );
  });

  it("has no foreign keys in M0", () => {
    expect(config.foreignKeys).toHaveLength(0);
  });

  it("has the scope check and a null-not-distinct unique key on (scope, owner_uid, wid, handle)", () => {
    expect(config.checks.map(c => c.name)).toContain("agent_profile_scope_check");
    const unique = config.uniqueConstraints.find(u => u.name === "agent_profile_scope_owner_wid_handle_key");
    expect(unique?.nullsNotDistinct).toBe(true);
    expect(unique?.columns.map(c => c.name)).toEqual(["scope", "owner_uid", "wid", "handle"]);
  });

  it("makes id a primary key with a random default", () => {
    const id = config.columns.find(c => c.name === "id");
    expect(id?.primary).toBe(true);
    expect(id?.hasDefault).toBe(true);
  });
});

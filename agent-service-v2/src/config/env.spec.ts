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
import { parseEnv } from "./env";

const DEFAULT_SECRET = "8a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d";

describe("parseEnv", () => {
  it("applies defaults for an empty environment", () => {
    const env = parseEnv({});
    expect(env.PORT).toBe(3002);
    expect(env.DATABASE_URL).toBe("postgres://texera:password@localhost:5432/texera_db");
    expect(env.TEXERA_DASHBOARD_SERVICE_ENDPOINT).toBe("http://localhost:8080");
    expect(env.LOG_LEVEL).toBe("info");
    expect(env.RUN_MIGRATIONS).toBe(true);
    expect(env.AUTH_JWT_SECRET).toBe(DEFAULT_SECRET);
  });

  it("coerces PORT from a string", () => {
    expect(parseEnv({ PORT: "4000" }).PORT).toBe(4000);
  });

  it("rejects a non-numeric or out-of-range PORT", () => {
    expect(() => parseEnv({ PORT: "abc" })).toThrow();
    expect(() => parseEnv({ PORT: "0" })).toThrow();
    expect(() => parseEnv({ PORT: "70000" })).toThrow();
  });

  it("lowercases AUTH_JWT_SECRET", () => {
    expect(parseEnv({ AUTH_JWT_SECRET: "ABCDEF0123" }).AUTH_JWT_SECRET).toBe("abcdef0123");
  });

  it("rejects 'random' in any case", () => {
    expect(() => parseEnv({ AUTH_JWT_SECRET: "random" })).toThrow(/cannot be 'random'/);
    expect(() => parseEnv({ AUTH_JWT_SECRET: "RANDOM" })).toThrow(/cannot be 'random'/);
  });

  it("rejects an empty AUTH_JWT_SECRET", () => {
    expect(() => parseEnv({ AUTH_JWT_SECRET: "" })).toThrow();
  });

  it("parses RUN_MIGRATIONS as a boolean", () => {
    expect(parseEnv({ RUN_MIGRATIONS: "false" }).RUN_MIGRATIONS).toBe(false);
    expect(parseEnv({ RUN_MIGRATIONS: "true" }).RUN_MIGRATIONS).toBe(true);
    expect(() => parseEnv({ RUN_MIGRATIONS: "yes" })).toThrow();
  });

  it("rejects an invalid TEXERA_DASHBOARD_SERVICE_ENDPOINT", () => {
    expect(() => parseEnv({ TEXERA_DASHBOARD_SERVICE_ENDPOINT: "not a url" })).toThrow();
  });

  it("accepts the four LOG_LEVEL values and rejects others", () => {
    for (const level of ["error", "warn", "info", "debug"]) {
      expect(parseEnv({ LOG_LEVEL: level }).LOG_LEVEL).toBe(level);
    }
    expect(() => parseEnv({ LOG_LEVEL: "trace" })).toThrow();
  });
});

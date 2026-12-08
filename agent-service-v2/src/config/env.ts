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

export const EnvSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3002),
  DATABASE_URL: z.string().min(1).default("postgres://texera:password@localhost:5432/texera_db"),
  TEXERA_DASHBOARD_SERVICE_ENDPOINT: z.string().url().default("http://localhost:8080"),
  LOG_LEVEL: z.enum(["error", "warn", "info", "debug"]).default("info"),
  /**
   * Any OpenAI-compatible chat-completions endpoint: LiteLLM (default, local-dev proxy), xAI
   * (https://api.x.ai/v1), OpenAI, Ollama, vLLM, ... The model comes from LLM_MODEL, else the agent profile.
   */
  LLM_BASE_URL: z.string().url().default("http://localhost:4000/v1"),
  LLM_API_KEY: z.string().default(process.env.LITELLM_MASTER_KEY ?? "sk-texera-internal-do-not-share"),
  LLM_MODEL: z.string().optional(),
  /** Name shown in logs / message metadata for the provider. */
  LLM_PROVIDER_NAME: z.string().default("openai-compatible"),
  AGENT_MAX_STEPS: z.coerce.number().int().min(1).max(50).default(12),
  /** Rough budget for conversation + workflow context, in characters (~4 chars per token). */
  AGENT_CONTEXT_CHARS: z.coerce.number().int().min(4000).default(120000),
  /** Computing-unit master (sync run endpoint /api/execution/:wid/:cuid/run). "{cuid}" is replaced per unit if present. */
  EXECUTION_ENDPOINT: z.string().default("http://localhost:8085"),
  /** Computing-unit managing service (GET /api/computing-unit lists the user's units). */
  COMPUTING_UNIT_MANAGING_ENDPOINT: z.string().url().default("http://localhost:8888"),
  AGENT_RUN_TIMEOUT_SECONDS: z.coerce.number().int().min(10).max(3600).default(300),
  RUN_MIGRATIONS: z
    .enum(["true", "false"])
    .default("true")
    .transform(v => v === "true"),

  // The secret the dashboard service signs login tokens with (HS256). Read the same way as
  // agent-service/src/config/env.ts: lowercased, and never "random", which the dashboard
  // service would turn into a per-process key that no other service can verify.
  AUTH_JWT_SECRET: z
    .string()
    .min(1)
    .default("8a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d")
    .transform(secret => secret.toLowerCase())
    .refine(secret => secret !== "random", {
      message: "AUTH_JWT_SECRET cannot be 'random': set it to the secret the dashboard service signs login tokens with",
    }),
});

export type Env = z.infer<typeof EnvSchema>;

/** Parses and validates a raw environment map. Throws a ZodError on invalid input. */
export function parseEnv(raw: Record<string, string | undefined>): Env {
  return EnvSchema.parse(raw);
}

export const env: Env = parseEnv(process.env);

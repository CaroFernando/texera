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

import { ErrorBodySchema } from "@texera-v2/protocol";
import type { z } from "zod";
import { getToken, useSession } from "../session";

/** A failed API call. `status` is 0 for network failures and for responses that did not match the schema. */
export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

export interface ApiFetchOptions<T> {
  method?: string;
  body?: unknown;
  schema?: z.ZodType<T, unknown>;
  signal?: AbortSignal;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Picks a user-facing message from an error response: agent-service-v2 envelope, Texera `{message}`, text, or status. */
function errorDetails(text: string, res: Response): { message: string; code?: string } {
  let parsed: unknown;
  let isJson = true;
  if (text.length > 0) {
    try {
      parsed = JSON.parse(text);
    } catch {
      isJson = false;
    }
  }

  const envelope = ErrorBodySchema.safeParse(parsed);
  if (envelope.success) {
    return { message: envelope.data.error.message, code: envelope.data.error.code };
  }
  if (isObject(parsed) && typeof parsed.message === "string" && parsed.message.length > 0) {
    return { message: parsed.message };
  }
  if (!isJson && text.trim().length > 0) {
    return { message: text.trim() };
  }
  return { message: res.statusText || `Request failed with status ${res.status}` };
}

/**
 * Same-origin JSON request. Attaches `Authorization: Bearer` when signed in, validates the
 * response with `schema` when given, and signs the user out on 401.
 */
export async function apiFetch<T>(path: string, opts: ApiFetchOptions<T> = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  const init: RequestInit = { method: opts.method ?? "GET", headers, signal: opts.signal };
  if (opts.body !== undefined) init.body = JSON.stringify(opts.body);

  let res: Response;
  try {
    res = await fetch(path, init);
  } catch (cause) {
    if (opts.signal?.aborted) throw cause;
    throw new ApiError(0, "Could not reach the server", "network_error");
  }

  const text = await res.text();

  // Only sign out the session that sent this request: a late 401 from before a re-login must not
  // end the new session.
  if (res.status === 401 && getToken() === token) {
    useSession.getState().signOut();
  }
  if (!res.ok) {
    const { message, code } = errorDetails(text, res);
    throw new ApiError(res.status, message, code);
  }

  let data: unknown;
  if (text.length > 0) {
    try {
      data = JSON.parse(text);
    } catch {
      throw new ApiError(0, `Unexpected non-JSON response from ${path}`, "invalid_response");
    }
  }

  if (!opts.schema) return data as T;
  const parsed = opts.schema.safeParse(data);
  if (!parsed.success) {
    throw new ApiError(0, `Unexpected response from ${path}`, "invalid_response");
  }
  return parsed.data;
}

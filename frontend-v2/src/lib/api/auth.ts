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

import { type LoginRequest, TokenResponseSchema } from "@texera-v2/protocol";
import { ApiError, apiFetch } from "./client";

/** Texera login. Resolves with the access token; the caller decides whether to store it. */
export async function login(username: string, password: string): Promise<string> {
  const body: LoginRequest = { username, password };
  try {
    const res = await apiFetch("/api/auth/login", {
      method: "POST",
      body,
      schema: TokenResponseSchema,
    });
    return res.accessToken;
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      throw new ApiError(401, "Incorrect username or password", error.code);
    }
    throw error;
  }
}

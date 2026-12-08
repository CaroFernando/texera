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

import { HealthResponseSchema, MeResponseSchema, type HealthResponse, type MeResponse } from "@texera-v2/protocol";
import { apiFetch } from "./client";

/** agent-service-v2 liveness and database status. */
export function getHealth(): Promise<HealthResponse> {
  return apiFetch<HealthResponse>("/api/v2/health", { schema: HealthResponseSchema });
}

/** The user the bearer token names, as agent-service-v2 verified it. */
export function getMe(): Promise<MeResponse> {
  return apiFetch<MeResponse>("/api/v2/me", { schema: MeResponseSchema });
}

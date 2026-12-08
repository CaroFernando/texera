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

import { createBrowserRouter, Navigate, type RouteObject } from "react-router";
import { LoginPage } from "@/features/auth/LoginPage";
import { NotFoundPage } from "@/features/NotFoundPage";
import { DatasetsPage } from "@/features/datasets/DatasetsPage";
import { WorkflowsPage } from "@/features/workflows/WorkflowsPage";
import { WorkspacePage } from "@/features/workflows/WorkspacePage";
import { GuestOnly, RequireAuth } from "./guards";
import { DEFAULT_PATH, LOGIN_PATH } from "./paths";

export const routes: RouteObject[] = [
  {
    path: LOGIN_PATH,
    element: (
      <GuestOnly>
        <LoginPage />
      </GuestOnly>
    ),
  },
  {
    element: <RequireAuth />,
    children: [
      { index: true, element: <Navigate to={DEFAULT_PATH} replace /> },
      { path: "workflows", element: <WorkflowsPage /> },
      { path: "workflows/:wid", element: <WorkspacePage /> },
      { path: "datasets", element: <DatasetsPage /> },
    ],
  },
  { path: "*", element: <NotFoundPage /> },
];

/** Browser router over the app routes. Call once and keep the instance. */
export function createAppRouter() {
  return createBrowserRouter(routes);
}

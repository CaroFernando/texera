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

import type { ReactNode } from "react";
import { Navigate, Outlet, useLocation } from "react-router";
import { isTokenExpired, useSession } from "@/lib/session";
import { fromPath, LOGIN_PATH } from "./paths";

function hasValidSession(token: string | null): token is string {
  return token !== null && !isTokenExpired(token);
}

/** Protected routes: without a valid session, go to the login page and remember where the user was headed. */
export function RequireAuth() {
  const token = useSession(s => s.token);
  const location = useLocation();
  if (!hasValidSession(token)) {
    return <Navigate to={LOGIN_PATH} replace state={{ from: location }} />;
  }
  return <Outlet />;
}

/** Login page: a signed-in user is sent on to where they were headed. */
export function GuestOnly({ children }: { children: ReactNode }) {
  const token = useSession(s => s.token);
  const location = useLocation();
  if (hasValidSession(token)) {
    return <Navigate to={fromPath(location.state)} replace />;
  }
  return children;
}

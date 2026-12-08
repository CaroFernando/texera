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

import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { useSession } from "@/lib/session";
import { jsonResponse, makeToken } from "@/lib/test-utils";
import { renderApp, stubApi } from "./test-utils";

const liveToken = makeToken({
  sub: "alice",
  userId: 1,
  email: "alice@example.com",
  role: "REGULAR",
  exp: 4_000_000_000,
});
const expiredToken = makeToken({ sub: "alice", userId: 1, exp: 1 });

function listEmpty() {
  return stubApi({ "GET /api/workflow/list": () => jsonResponse([]) });
}

describe("routes", () => {
  beforeEach(() => {
    useSession.getState().signOut();
  });

  it("sends an unauthenticated visit to /workflows to the login page, remembering the target", async () => {
    const router = renderApp(["/workflows"]);

    expect(await screen.findByRole("heading", { name: "Sign in to Texera" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/login");
    expect(router.state.location.state).toMatchObject({ from: { pathname: "/workflows" } });
  });

  it("sends a signed-in visit to /login on to /workflows", async () => {
    listEmpty();
    useSession.getState().signIn(liveToken);
    const router = renderApp(["/login"]);

    expect(await screen.findByText("No workflows yet")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/workflows");
  });

  it("treats an expired session as signed out", async () => {
    useSession.getState().signIn(expiredToken);
    const router = renderApp(["/workflows"]);

    expect(await screen.findByRole("heading", { name: "Sign in to Texera" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/login");
  });

  it("redirects / to /workflows for a signed-in user", async () => {
    listEmpty();
    useSession.getState().signIn(liveToken);
    const router = renderApp(["/"]);

    expect(await screen.findByText("No workflows yet")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/workflows");
  });

  it("renders the not-found page for an unknown path", async () => {
    renderApp(["/no/such/page"]);

    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeInTheDocument();
  });
});

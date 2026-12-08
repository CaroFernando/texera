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

import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { renderApp, stubApi } from "@/app/test-utils";
import { useSession } from "@/lib/session";
import { jsonResponse, makeToken } from "@/lib/test-utils";

const liveToken = makeToken({
  sub: "alice",
  userId: 1,
  email: "alice@example.com",
  role: "REGULAR",
  exp: 4_000_000_000,
});

async function fillAndSubmit(username: string, password: string) {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Username"), username);
  await user.type(screen.getByLabelText("Password"), password);
  await user.click(screen.getByRole("button", { name: "Sign in" }));
}

describe("LoginPage", () => {
  beforeEach(() => {
    useSession.getState().signOut();
  });

  it("keeps the sign-in button disabled until both fields have a value", async () => {
    renderApp(["/login"]);
    const user = userEvent.setup();
    const button = screen.getByRole("button", { name: "Sign in" });
    expect(button).toBeDisabled();

    await user.type(screen.getByLabelText("Username"), "alice");
    expect(button).toBeDisabled();

    await user.type(screen.getByLabelText("Password"), "secret");
    expect(button).toBeEnabled();
  });

  it("posts the typed credentials, stores the session and lands on /workflows", async () => {
    const fetchMock = stubApi({
      "POST /api/auth/login": () => jsonResponse({ accessToken: liveToken }),
      "GET /api/workflow/list": () => jsonResponse([]),
    });
    const router = renderApp(["/login"]);

    await fillAndSubmit("alice", "secret");

    expect(await screen.findByText("No workflows yet")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/workflows");
    expect(useSession.getState().token).toBe(liveToken);
    expect(useSession.getState().user?.uid).toBe(1);

    const loginCall = fetchMock.mock.calls.find(([input]) => input === "/api/auth/login") as unknown as [
      string,
      RequestInit,
    ];
    expect(loginCall[1].method).toBe("POST");
    expect(JSON.parse(loginCall[1].body as string)).toEqual({ username: "alice", password: "secret" });
  });

  it("returns to the page the user was headed for", async () => {
    stubApi({ "POST /api/auth/login": () => jsonResponse({ accessToken: liveToken }) });
    const router = renderApp([{ pathname: "/login", state: { from: { pathname: "/workflows/7" } } }]);

    await fillAndSubmit("alice", "secret");

    expect(await screen.findByLabelText("Joining the workflow")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/workflows/7");
  });

  it("shows the server's message for a 401 and stays on the login page", async () => {
    stubApi({ "POST /api/auth/login": () => jsonResponse({ message: "bad" }, 401) });
    const router = renderApp(["/login"]);

    await fillAndSubmit("alice", "wrong");

    expect(await screen.findByRole("alert")).toHaveTextContent("Incorrect username or password");
    expect(router.state.location.pathname).toBe("/login");
    expect(useSession.getState().token).toBeNull();
  });

  it("shows the network message when the server cannot be reached", async () => {
    stubApi({ "POST /api/auth/login": () => Promise.reject(new TypeError("Failed to fetch")) });
    renderApp(["/login"]);

    await fillAndSubmit("alice", "secret");

    expect(await screen.findByRole("alert")).toHaveTextContent("Can't reach the Texera server. Is it running?");
  });

  it("re-enables the form after a failed attempt so the user can retry", async () => {
    stubApi({ "POST /api/auth/login": () => jsonResponse({ message: "bad" }, 401) });
    renderApp(["/login"]);

    await fillAndSubmit("alice", "wrong");
    await screen.findByRole("alert");

    await waitFor(() => expect(screen.getByLabelText("Password")).toBeEnabled());
    expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled();
  });
});

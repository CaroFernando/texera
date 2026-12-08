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

import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderApp, stubApi } from "@/app/test-utils";
import { useSession } from "@/lib/session";
import { dashboardRow, jsonResponse, makeToken } from "@/lib/test-utils";

const token = makeToken({ sub: "alice", userId: 1, email: "alice@example.com", role: "REGULAR", exp: 4_000_000_000 });

/** A mutable server-side list the mocked API reads from. */
function serverWith(rows: unknown[]) {
  const state = { rows };
  return state;
}

function deleteCalls(fetchMock: ReturnType<typeof stubApi>) {
  return fetchMock.mock.calls.filter(([input, init]) => input === "/api/workflow/delete" && init?.method === "POST");
}

describe("WorkflowsPage", () => {
  beforeEach(() => {
    useSession.getState().signIn(token);
  });

  afterEach(() => {
    useSession.getState().signOut();
  });

  it("lists the most recently modified workflow first, each linking to its workspace", async () => {
    const shared = { ...dashboardRow(2, "Shared flow", 900), isOwner: false, ownerName: "bob" };
    stubApi({ "GET /api/workflow/list": () => jsonResponse([dashboardRow(1, "Alpha", 100), shared]) });
    renderApp(["/workflows"]);

    const list = await screen.findByRole("list");
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(within(items[0]!).getByRole("link", { name: "Shared flow" })).toHaveAttribute("href", "/workflows/2");
    expect(within(items[1]!).getByRole("link", { name: "Alpha" })).toHaveAttribute("href", "/workflows/1");
    expect(within(items[0]!).getByText("bob")).toBeInTheDocument();
    expect(within(items[1]!).getByText("You")).toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument(); // count in the header
  });

  it("filters by name case-insensitively and reports when nothing matches", async () => {
    stubApi({
      "GET /api/workflow/list": () => jsonResponse([dashboardRow(1, "Sales Pipeline"), dashboardRow(2, "Weather")]),
    });
    renderApp(["/workflows"]);
    await screen.findByRole("link", { name: "Sales Pipeline" });

    const user = userEvent.setup();
    const search = screen.getByRole("searchbox", { name: "Search workflows" });

    await user.type(search, "SALES");
    expect(screen.getByRole("link", { name: "Sales Pipeline" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Weather" })).not.toBeInTheDocument();

    await user.clear(search);
    await user.type(search, "zzz");
    expect(screen.getByText(/No workflows match “zzz”/)).toBeInTheDocument();
  });

  it("shows the empty state with a way to create the first workflow", async () => {
    stubApi({ "GET /api/workflow/list": () => jsonResponse([]) });
    renderApp(["/workflows"]);

    expect(await screen.findByText("No workflows yet")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "New workflow" }).length).toBeGreaterThan(0);
  });

  it("shows the error with a Retry that refetches the list", async () => {
    let failing = true;
    stubApi({
      "GET /api/workflow/list": () =>
        failing ? jsonResponse({ message: "backend down" }, 500) : jsonResponse([dashboardRow(1, "Recovered")]),
    });
    renderApp(["/workflows"]);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("backend down");

    failing = false;
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByRole("link", { name: "Recovered" })).toBeInTheDocument();
  });

  it("creates a workflow and navigates to its workspace", async () => {
    const server = serverWith([]);
    const fetchMock = stubApi({
      "GET /api/workflow/list": () => jsonResponse(server.rows),
      "POST /api/workflow/create": () => jsonResponse(dashboardRow(42, "Untitled workflow")),
    });
    const router = renderApp(["/workflows"]);
    await screen.findByText("No workflows yet");

    const user = userEvent.setup();
    await user.click(screen.getAllByRole("button", { name: "New workflow" })[0]!);

    expect(await screen.findByLabelText("Joining the workflow")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/workflows/42");

    const createCall = fetchMock.mock.calls.find(([input]) => input === "/api/workflow/create") as unknown as [
      string,
      RequestInit,
    ];
    expect(JSON.parse(createCall[1].body as string).name).toBe("Untitled workflow");
  });

  it("asks before deleting and deletes only when the user confirms", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const server = serverWith([dashboardRow(1, "Alpha", 100)]);
    const fetchMock = stubApi({
      "GET /api/workflow/list": () => jsonResponse(server.rows),
      "POST /api/workflow/delete": () => {
        server.rows = [];
        return new Response(null, { status: 204 });
      },
    });
    renderApp(["/workflows"]);
    await screen.findByRole("link", { name: "Alpha" });

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Delete Alpha" }));

    expect(confirm).toHaveBeenCalledWith("Delete “Alpha”? This can't be undone.");
    await waitFor(() => expect(deleteCalls(fetchMock)).toHaveLength(1));
    const body = JSON.parse((deleteCalls(fetchMock)[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body).toEqual({ wids: [1] });
    expect(await screen.findByText("No workflows yet")).toBeInTheDocument();
  });

  it("does not delete when the user cancels the confirmation", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const fetchMock = stubApi({
      "GET /api/workflow/list": () => jsonResponse([dashboardRow(1, "Alpha", 100)]),
    });
    renderApp(["/workflows"]);
    await screen.findByRole("link", { name: "Alpha" });

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Delete Alpha" }));

    expect(deleteCalls(fetchMock)).toHaveLength(0);
    expect(screen.getByRole("link", { name: "Alpha" })).toBeInTheDocument();
  });

  it("shows no delete button for workflows the user does not own", async () => {
    const shared = { ...dashboardRow(2, "Not mine"), isOwner: false, ownerName: "bob" };
    stubApi({ "GET /api/workflow/list": () => jsonResponse([shared]) });
    renderApp(["/workflows"]);

    await screen.findByRole("link", { name: "Not mine" });
    expect(screen.queryByRole("button", { name: "Delete Not mine" })).not.toBeInTheDocument();
  });

  it("reports a refused delete in an alert and keeps the workflow listed", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    stubApi({
      "GET /api/workflow/list": () => jsonResponse([dashboardRow(1, "Alpha", 100)]),
      "POST /api/workflow/delete": () => jsonResponse({ message: "Only the owner can delete" }, 403),
    });
    renderApp(["/workflows"]);
    await screen.findByRole("link", { name: "Alpha" });

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Delete Alpha" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Only the owner can delete");
    expect(screen.getByRole("link", { name: "Alpha" })).toBeInTheDocument();
  });

  it("signs out: clears the session and shows the login page", async () => {
    stubApi({ "GET /api/workflow/list": () => jsonResponse([]) });
    const router = renderApp(["/workflows"]);
    await screen.findByText("No workflows yet");

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "User menu" }));
    await user.click(screen.getByRole("menuitem", { name: "Sign out" }));

    expect(await screen.findByRole("heading", { name: "Sign in to Texera" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/login");
    expect(useSession.getState().token).toBeNull();
  });
});

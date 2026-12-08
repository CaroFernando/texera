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

import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import "@/features/canvas/test-dom";

// Never open a real WebSocket in jsdom: the editor gets a fixed, connecting session.
vi.mock("@/features/collab/useCollabDoc", () => ({
  useCollabDoc: () => ({
    doc: new Y.Doc(),
    status: "connecting",
    readOnly: false,
    peers: [],
    setCursor: () => {},
    setSelection: () => {},
  }),
}));
import { renderApp, stubApi } from "@/app/test-utils";
import { useSession } from "@/lib/session";
import { dashboardRow, jsonResponse, makeToken } from "@/lib/test-utils";
import { parseWid } from "./wid";

const token = makeToken({ sub: "alice", userId: 1, email: "alice@example.com", role: "REGULAR", exp: 4_000_000_000 });

describe("parseWid", () => {
  it("accepts positive integers only", () => {
    expect(parseWid("1")).toBe(1);
    expect(parseWid("123456")).toBe(123456);
    expect(parseWid("0")).toBeNull();
    expect(parseWid("-3")).toBeNull();
    expect(parseWid("1.5")).toBeNull();
    expect(parseWid("12abc")).toBeNull();
    expect(parseWid("")).toBeNull();
    expect(parseWid(undefined)).toBeNull();
    expect(parseWid("99999999999999999999")).toBeNull();
  });
});

describe("WorkspacePage", () => {
  beforeEach(() => {
    useSession.getState().signIn(token);
  });

  afterEach(() => {
    useSession.getState().signOut();
  });

  it("shows the workflow name from the list cache in the breadcrumb", async () => {
    stubApi({ "GET /api/workflow/list": () => jsonResponse([dashboardRow(5, "Sales Pipeline", 100)]) });
    const router = renderApp(["/workflows"]);

    const user = userEvent.setup();
    await user.click(await screen.findByRole("link", { name: "Sales Pipeline" }));

    expect(await screen.findByLabelText("Joining the workflow")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/workflows/5");
    const crumbs = within(screen.getByRole("navigation", { name: "Breadcrumb" }));
    expect(crumbs.getByText("Sales Pipeline")).toBeInTheDocument();
    expect(crumbs.getByRole("link", { name: "Workflows" })).toHaveAttribute("href", "/workflows");
  });

  it("falls back to the workflow id in the breadcrumb when the name is not cached", async () => {
    stubApi({});
    renderApp(["/workflows/9"]);

    const crumbs = await screen.findByRole("navigation", { name: "Breadcrumb" });
    expect(within(crumbs).getByText("Workflow 9")).toBeInTheDocument();
  });

  it.each(["abc", "0", "-2", "1.5"])("shows Workflow not found for the invalid id %s", async wid => {
    stubApi({});
    renderApp([`/workflows/${wid}`]);

    expect(await screen.findByText("Workflow not found")).toBeInTheDocument();
    expect(screen.queryByLabelText("Joining the workflow")).not.toBeInTheDocument();
  });
});

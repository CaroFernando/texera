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

import { DEFAULT_WORKFLOW_NAME, EMPTY_WORKFLOW_CONTENT } from "@texera-v2/protocol";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSession } from "../session";
import { dashboardRow, jsonResponse, makeToken } from "../test-utils";
import { ApiError } from "./client";
import { createWorkflow, deleteWorkflow, listWorkflows } from "./workflows";

type FetchCall = [string, RequestInit];

function stubFetch(response: Response) {
  const fn = vi.fn(async () => response.clone());
  vi.stubGlobal("fetch", fn);
  return fn;
}

describe("listWorkflows", () => {
  beforeEach(() => {
    useSession.getState().signOut();
  });

  it("GETs /api/workflow/list and maps rows to summaries", async () => {
    const fetchMock = stubFetch(jsonResponse([dashboardRow(5, "Alpha", 2_000)]));

    const list = await listWorkflows();

    const [path, init] = fetchMock.mock.calls[0] as unknown as FetchCall;
    expect(path).toBe("/api/workflow/list");
    expect(init.method).toBe("GET");
    expect(list).toEqual([
      {
        wid: 5,
        name: "Alpha",
        description: "",
        ownerName: "alice",
        isOwner: true,
        accessLevel: "WRITE",
        createdAt: 1_000,
        lastModifiedAt: 2_000,
      },
    ]);
  });

  it("sorts most recently modified first and puts workflows without a timestamp last", async () => {
    stubFetch(
      jsonResponse([
        dashboardRow(1, "no-time", null),
        dashboardRow(2, "old", 100),
        dashboardRow(3, "new", 900),
        dashboardRow(4, "also-no-time", null),
      ]),
    );

    const names = (await listWorkflows()).map(w => w.name);

    expect(names).toEqual(["new", "old", "no-time", "also-no-time"]);
  });

  it("parses ISO string timestamps", async () => {
    const row = dashboardRow(9, "iso");
    row.workflow.lastModifiedTime = "2026-01-02T03:04:05Z" as unknown as number;
    stubFetch(jsonResponse([row]));

    const [only] = await listWorkflows();

    expect(only?.lastModifiedAt).toBe(Date.parse("2026-01-02T03:04:05Z"));
  });

  it("returns an empty array for an empty list", async () => {
    stubFetch(jsonResponse([]));
    await expect(listWorkflows()).resolves.toEqual([]);
  });

  it("rejects a response that is not an array of workflows", async () => {
    stubFetch(jsonResponse({ workflows: [] }));
    const error = await listWorkflows().catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 0, code: "invalid_response" });
  });

  it("sends the Bearer token when signed in", async () => {
    const token = makeToken({ sub: "alice", userId: 1, exp: 4_000_000_000 });
    useSession.getState().signIn(token);
    const fetchMock = stubFetch(jsonResponse([]));

    await listWorkflows();

    const init = (fetchMock.mock.calls[0] as unknown as FetchCall)[1];
    expect(new Headers(init.headers).get("authorization")).toBe(`Bearer ${token}`);
  });
});

describe("createWorkflow", () => {
  it("POSTs name and empty content to /api/workflow/create and returns the summary", async () => {
    const fetchMock = stubFetch(jsonResponse(dashboardRow(11, "My flow", 500)));

    const created = await createWorkflow("My flow");

    const [path, init] = fetchMock.mock.calls[0] as unknown as FetchCall;
    expect(path).toBe("/api/workflow/create");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({
      name: "My flow",
      content: JSON.stringify(EMPTY_WORKFLOW_CONTENT),
    });
    expect(created.wid).toBe(11);
    expect(created.name).toBe("My flow");
  });

  it("uses the default name when none is given", async () => {
    const fetchMock = stubFetch(jsonResponse(dashboardRow(12, DEFAULT_WORKFLOW_NAME)));

    await createWorkflow();

    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as FetchCall)[1].body as string);
    expect(body.name).toBe(DEFAULT_WORKFLOW_NAME);
  });

  it("trims the name and falls back to the default when it is blank", async () => {
    const fetchMock = stubFetch(jsonResponse(dashboardRow(13, DEFAULT_WORKFLOW_NAME)));

    await createWorkflow("   ");
    expect(JSON.parse((fetchMock.mock.calls[0] as unknown as FetchCall)[1].body as string).name).toBe(
      DEFAULT_WORKFLOW_NAME,
    );

    await createWorkflow("  padded  ");
    expect(JSON.parse((fetchMock.mock.calls[1] as unknown as FetchCall)[1].body as string).name).toBe("padded");
  });

  it("propagates a server error", async () => {
    stubFetch(jsonResponse({ message: "quota exceeded" }, 400));
    const error = await createWorkflow("x").catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 400, message: "quota exceeded" });
  });
});

describe("deleteWorkflow", () => {
  it("POSTs {wids: [wid]} to /api/workflow/delete and resolves on an empty 200", async () => {
    const fetchMock = stubFetch(new Response(null, { status: 204 }));

    await expect(deleteWorkflow(7)).resolves.toBeUndefined();

    const [path, init] = fetchMock.mock.calls[0] as unknown as FetchCall;
    expect(path).toBe("/api/workflow/delete");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ wids: [7] });
  });

  it("rejects with ApiError status 403 when the user does not own the workflow", async () => {
    stubFetch(jsonResponse({ message: "Only the owner can delete this workflow" }, 403));

    const error = await deleteWorkflow(7).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 403, message: "Only the owner can delete this workflow" });
  });
});

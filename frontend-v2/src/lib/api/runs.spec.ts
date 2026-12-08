import { makeRun } from "@/features/workflow-state/test-fixtures";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSession } from "../session";
import { jsonResponse } from "../test-utils";
import { ApiError } from "./client";
import { AgentConflictError } from "./agent-state";
import { approveRun, cancelRun, denyRun, getRun, getRunResult, listRuns } from "./runs";

type FetchCall = [string, RequestInit];

function stubFetch(response: Response) {
  const fn = vi.fn(async () => response.clone());
  vi.stubGlobal("fetch", fn);
  return fn;
}

function call(fn: ReturnType<typeof stubFetch>): FetchCall {
  return fn.mock.calls[0] as unknown as FetchCall;
}

const RESULT = { operatorId: "op1", resultMode: "table", rows: [{ a: 1 }], totalRowCount: 1, truncated: false };

describe("runs API", () => {
  beforeEach(() => {
    useSession.getState().signOut();
  });

  it("lists a workflow's runs", async () => {
    const fetchMock = stubFetch(jsonResponse([makeRun({ id: "r1" }), makeRun({ id: "r2", number: 2 })]));
    const runs = await listRuns(7);
    expect(call(fetchMock)[0]).toBe("/api/v2/workflows/7/runs");
    expect(call(fetchMock)[1].method).toBe("GET");
    expect(runs.map(r => r.id)).toEqual(["r1", "r2"]);
  });

  it("rejects a malformed run list with invalid_response", async () => {
    stubFetch(jsonResponse([{ id: "r1" }]));
    await expect(listRuns(7)).rejects.toMatchObject({ code: "invalid_response" });
  });

  it("gets one run", async () => {
    const fetchMock = stubFetch(jsonResponse(makeRun({ id: "r1", status: "running" })));
    const run = await getRun("r1");
    expect(call(fetchMock)[0]).toBe("/api/v2/runs/r1");
    expect(run.status).toBe("running");
  });

  it("fetches an operator's result rows with the operator id as a query parameter", async () => {
    const fetchMock = stubFetch(jsonResponse(RESULT));
    const result = await getRunResult("r1", "op/1");
    expect(call(fetchMock)[0]).toBe("/api/v2/runs/r1/result?operatorId=op%2F1");
    expect(result.rows).toEqual([{ a: 1 }]);
  });

  it("approves, denies and cancels a run with POST and returns it", async () => {
    const approve = stubFetch(jsonResponse(makeRun({ id: "r1", status: "queued" })));
    expect((await approveRun("r1")).status).toBe("queued");
    expect(call(approve)[0]).toBe("/api/v2/runs/r1/approve");
    expect(call(approve)[1].method).toBe("POST");

    const deny = stubFetch(jsonResponse(makeRun({ id: "r1", status: "denied" })));
    expect((await denyRun("r1")).status).toBe("denied");
    expect(call(deny)[0]).toBe("/api/v2/runs/r1/deny");

    const cancel = stubFetch(jsonResponse(makeRun({ id: "r1", status: "cancelled" })));
    expect((await cancelRun("r1")).status).toBe("cancelled");
    expect(call(cancel)[0]).toBe("/api/v2/runs/r1/cancel");
  });

  it("turns a 409 that carries the run into an AgentConflictError with the run", async () => {
    const current = makeRun({ id: "r1", status: "running" });
    stubFetch(jsonResponse({ message: "Run is not pending", run: current }, 409));
    const error = await approveRun("r1").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AgentConflictError);
    expect(error).toMatchObject({
      status: 409,
      message: "Run is not pending",
      body: { run: { id: "r1", status: "running" } },
    });
  });

  it("keeps a 409 without a run as an AgentConflictError with no run in the body", async () => {
    stubFetch(jsonResponse({ message: "Run is not pending" }, 409));
    const error = await denyRun("r1").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AgentConflictError);
    expect((error as AgentConflictError<{ run?: unknown }>).body.run).toBeUndefined();
  });

  it("throws a plain ApiError for other failures", async () => {
    stubFetch(jsonResponse({ error: { code: "forbidden", message: "Only writers may cancel" } }, 403));
    const error = await cancelRun("r1").catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(AgentConflictError);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 403, message: "Only writers may cancel", code: "forbidden" });
  });
});

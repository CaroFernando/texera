import { DEFAULT_AUTONOMY, GROUP_ORIGIN } from "@texera-v2/protocol";
import { makeAnnotation, makeDraft, makeProposal, makeState } from "@/features/workflow-state/test-fixtures";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSession } from "../session";
import { jsonResponse } from "../test-utils";
import { ApiError } from "./client";
import {
  AgentConflictError,
  acceptProposal,
  breakLock,
  getAgentState,
  keepProposal,
  rejectProposal,
  resolveAnnotation,
  revertProposal,
  updateAgentSettings,
} from "./agent-state";

type FetchCall = [string, RequestInit];

function stubFetch(response: Response) {
  const fn = vi.fn(async () => response.clone());
  vi.stubGlobal("fetch", fn);
  return fn;
}

function call(fn: ReturnType<typeof stubFetch>, index = 0): FetchCall {
  return fn.mock.calls[index] as unknown as FetchCall;
}

describe("agent state API", () => {
  beforeEach(() => {
    useSession.getState().signOut();
  });

  it("GETs the workflow state and parses it", async () => {
    const proposal = makeProposal({ id: "p1" });
    const fetchMock = stubFetch(
      jsonResponse(makeState({ proposals: [proposal], annotations: [makeAnnotation({ id: "n1" })] })),
    );
    const state = await getAgentState(7);
    expect(call(fetchMock)[0]).toBe("/api/v2/workflows/7/state");
    expect(call(fetchMock)[1].method).toBe("GET");
    expect(state.proposals[0]?.id).toBe("p1");
    expect(state.settings).toEqual(DEFAULT_AUTONOMY);
  });

  it("keeps the live drafts of the state", async () => {
    stubFetch(jsonResponse(makeState({ drafts: [makeDraft({ turnId: "t7" })] })));
    const state = await getAgentState(7);
    expect(state.drafts.map(d => d.turnId)).toEqual(["t7"]);
  });

  it("parses an old state without drafts or proposal origins", async () => {
    const { drafts: _d, ...legacyState } = makeState();
    const { origin: _o, ...legacyProposal } = makeProposal({ id: "p1" });
    stubFetch(jsonResponse({ ...legacyState, proposals: [legacyProposal] }));
    const state = await getAgentState(7);
    expect(state.drafts).toEqual([]);
    expect(state.proposals[0]?.origin).toEqual(GROUP_ORIGIN);
  });

  it("keeps the origin of a private-chat proposal", async () => {
    const origin = { chatVisibility: "private" as const, ownerName: "bob" };
    stubFetch(jsonResponse(makeState({ proposals: [makeProposal({ id: "p1", origin })] })));
    const state = await getAgentState(7);
    expect(state.proposals[0]?.origin).toEqual(origin);
  });

  it("rejects a malformed state with invalid_response", async () => {
    stubFetch(jsonResponse({ proposals: "nope" }));
    await expect(getAgentState(7)).rejects.toMatchObject({ code: "invalid_response" });
  });

  it("accepts a proposal and returns its warnings", async () => {
    const accepted = makeProposal({ id: "p1", status: "accepted" });
    const fetchMock = stubFetch(jsonResponse({ proposal: accepted, warnings: ["Operator renamed"] }));
    const result = await acceptProposal("p1");
    expect(call(fetchMock)[0]).toBe("/api/v2/proposals/p1/accept");
    expect(call(fetchMock)[1].method).toBe("POST");
    expect(result.proposal.status).toBe("accepted");
    expect(result.warnings).toEqual(["Operator renamed"]);
  });

  it("turns an accept 409 into an AgentConflictError carrying the stale proposal", async () => {
    const stale = makeProposal({
      id: "p1",
      status: "stale",
      conflicts: [{ entityId: "op1", label: "Filter", by: "ana" }],
    });
    stubFetch(jsonResponse({ proposal: stale }, 409));
    const error = await acceptProposal("p1").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AgentConflictError);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 409, body: { proposal: { id: "p1", status: "stale" } } });
  });

  it("keeps a plain ApiError for a 409 whose body is not a stale proposal", async () => {
    stubFetch(jsonResponse({ error: { code: "conflict", message: "Locked" } }, 409));
    const error = await acceptProposal("p1").catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(AgentConflictError);
    expect(error).toMatchObject({ status: 409, message: "Locked", code: "conflict" });
  });

  it("turns a revert 409 into an AgentConflictError with the conflicts", async () => {
    stubFetch(
      jsonResponse(
        { message: "Filter changed since", conflicts: [{ entityId: "op1", label: "Filter", by: "ana" }] },
        409,
      ),
    );
    const error = await revertProposal("p1").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AgentConflictError);
    expect(error).toMatchObject({
      status: 409,
      message: "Filter changed since",
      body: { conflicts: [{ entityId: "op1", label: "Filter", by: "ana" }] },
    });
  });

  it("rejects, reverts and keeps a proposal with POST and returns it", async () => {
    const rejected = makeProposal({ id: "p1", status: "rejected" });
    const reject = stubFetch(jsonResponse({ proposal: rejected }));
    expect((await rejectProposal("p1")).status).toBe("rejected");
    expect(call(reject)[0]).toBe("/api/v2/proposals/p1/reject");

    const revert = stubFetch(jsonResponse({ proposal: makeProposal({ id: "p1", status: "reverted" }) }));
    expect((await revertProposal("p1")).status).toBe("reverted");
    expect(call(revert)[0]).toBe("/api/v2/proposals/p1/revert");

    const keep = stubFetch(jsonResponse({ proposal: makeProposal({ id: "p1" }) }));
    await keepProposal("p1");
    expect(call(keep)[0]).toBe("/api/v2/proposals/p1/keep");
    expect(call(keep)[1].method).toBe("POST");
  });

  it("breaks a lock on an operator with the operator id encoded", async () => {
    const fetchMock = stubFetch(new Response(null, { status: 200 }));
    await breakLock(7, "op/1");
    expect(call(fetchMock)[0]).toBe("/api/v2/workflows/7/locks/op%2F1/break");
    expect(call(fetchMock)[1].method).toBe("POST");
  });

  it("throws the server message when breaking a lock fails", async () => {
    stubFetch(jsonResponse({ error: { code: "not_found", message: "No such lock" } }, 404));
    await expect(breakLock(7, "op1")).rejects.toMatchObject({ status: 404, message: "No such lock" });
  });

  it("resolves an annotation", async () => {
    const fetchMock = stubFetch(jsonResponse({ annotation: makeAnnotation({ id: "n1", status: "resolved" }) }));
    const annotation = await resolveAnnotation("n1");
    expect(call(fetchMock)[0]).toBe("/api/v2/annotations/n1/resolve");
    expect(annotation.status).toBe("resolved");
  });

  it("PUTs a partial settings update and returns the settings", async () => {
    const settings = { ...DEFAULT_AUTONOMY, edit: "auto" as const };
    const fetchMock = stubFetch(jsonResponse(settings));
    const result = await updateAgentSettings(7, { edit: "auto" });
    expect(call(fetchMock)[0]).toBe("/api/v2/workflows/7/agent-settings");
    expect(call(fetchMock)[1].method).toBe("PUT");
    expect(JSON.parse(call(fetchMock)[1].body as string)).toEqual({ edit: "auto" });
    expect(result.edit).toBe("auto");
  });
});

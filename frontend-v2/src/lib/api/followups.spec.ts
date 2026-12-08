import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeFollowUp } from "@/features/chat-data/test-fixtures";
import { useSession } from "../session";
import { jsonResponse, makeToken } from "../test-utils";
import { ApiError } from "./client";
import { cancelFollowUp, listFollowUps } from "./followups";

type FetchCall = [string, RequestInit];

function stubFetch(response: Response) {
  const fn = vi.fn(async () => response.clone());
  vi.stubGlobal("fetch", fn);
  return fn;
}

function lastCall(fn: ReturnType<typeof stubFetch>): FetchCall {
  return fn.mock.calls[0] as unknown as FetchCall;
}

describe("follow-ups REST client", () => {
  beforeEach(() => {
    useSession.getState().signOut();
    vi.unstubAllGlobals();
  });

  it("lists the follow-ups of a chat", async () => {
    const fetchMock = stubFetch(jsonResponse([makeFollowUp({ id: "f1" }), makeFollowUp({ id: "f2", status: "done" })]));
    const rows = await listFollowUps("c1");
    const [path, init] = lastCall(fetchMock);
    expect(path).toBe("/api/v2/chats/c1/followups");
    expect(init.method).toBe("GET");
    expect(rows.map(r => r.id)).toEqual(["f1", "f2"]);
  });

  it("encodes the chat id in the list path", async () => {
    const fetchMock = stubFetch(jsonResponse([]));
    await listFollowUps("a/b");
    expect(lastCall(fetchMock)[0]).toBe("/api/v2/chats/a%2Fb/followups");
  });

  it("sends the bearer token when signed in", async () => {
    const token = makeToken({ userId: 2, sub: "bob", exp: Math.floor(Date.now() / 1000) + 600 });
    useSession.getState().signIn(token);
    const fetchMock = stubFetch(jsonResponse([]));
    await listFollowUps("c1");
    const [, init] = lastCall(fetchMock);
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${token}`);
  });

  it("rejects a list response that does not match the protocol", async () => {
    stubFetch(jsonResponse([{ id: "f1" }]));
    await expect(listFollowUps("c1")).rejects.toMatchObject({ code: "invalid_response" });
  });

  it("cancels with DELETE and returns the cancelled row", async () => {
    const cancelled = makeFollowUp({ id: "f1", status: "cancelled", detail: "Cancelled by bob" });
    const fetchMock = stubFetch(jsonResponse(cancelled));
    const row = await cancelFollowUp("f1");
    const [path, init] = lastCall(fetchMock);
    expect(path).toBe("/api/v2/followups/f1");
    expect(init.method).toBe("DELETE");
    expect(row.status).toBe("cancelled");
    expect(row.detail).toBe("Cancelled by bob");
  });

  it("surfaces 409 when the follow-up is no longer pending", async () => {
    stubFetch(jsonResponse({ error: { code: "conflict", message: "Follow-up is not pending" } }, 409));
    const error = await cancelFollowUp("f1").catch(e => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 409, message: "Follow-up is not pending" });
  });

  it("surfaces 404 for an unknown follow-up", async () => {
    stubFetch(jsonResponse({ error: { code: "not_found", message: "Follow-up not found" } }, 404));
    await expect(cancelFollowUp("nope")).rejects.toMatchObject({ status: 404 });
  });
});

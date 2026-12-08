import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSession } from "../session";
import { jsonResponse } from "../test-utils";
import { ApiError } from "./client";
import { cloneVersion, getVersion, listVersions, restoreVersion } from "./versions";

type FetchCall = [string, RequestInit];

function stubFetch(response: Response) {
  const fn = vi.fn(async () => response.clone());
  vi.stubGlobal("fetch", fn);
  return fn;
}

function call(fn: ReturnType<typeof stubFetch>): FetchCall {
  return fn.mock.calls[0] as unknown as FetchCall;
}

const WORKFLOW_CONTENT = { operators: [{ operatorID: "scan" }], links: [], operatorPositions: {} };

describe("versions API", () => {
  beforeEach(() => {
    useSession.getState().signOut();
  });

  it("lists a workflow's versions", async () => {
    const entries = [{ vId: 3, creationTime: 1_700_000_000_000, content: "{}", importance: true }];
    const fetchMock = stubFetch(jsonResponse(entries));
    const result = await listVersions(7);
    expect(call(fetchMock)[0]).toBe("/api/version/7");
    expect(call(fetchMock)[1].method).toBe("GET");
    expect(result).toEqual(entries);
  });

  it("rejects a malformed version list with invalid_response", async () => {
    stubFetch(jsonResponse([{ vId: "3" }]));
    await expect(listVersions(7)).rejects.toMatchObject({ code: "invalid_response" });
  });

  it("parses the content string of a version into the workflow content", async () => {
    const fetchMock = stubFetch(jsonResponse({ wid: 7, name: "wf", content: JSON.stringify(WORKFLOW_CONTENT) }));
    const content = await getVersion(7, 3);
    expect(call(fetchMock)[0]).toBe("/api/version/7/3");
    expect(content.operators.map(o => o.operatorID)).toEqual(["scan"]);
  });

  it("rejects a version whose content is not valid JSON with invalid_content", async () => {
    stubFetch(jsonResponse({ wid: 7, name: "wf", content: "{not json" }));
    const error = await getVersion(7, 3).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ code: "invalid_content" });
  });

  it("rejects content that is JSON but not a workflow", async () => {
    stubFetch(jsonResponse({ wid: 7, name: "wf", content: JSON.stringify({ hello: "world" }) }));
    await expect(getVersion(7, 3)).rejects.toMatchObject({ code: "invalid_content" });
  });

  it("restores a version with POST and the version id", async () => {
    const fetchMock = stubFetch(new Response(null, { status: 200 }));
    await expect(restoreVersion(7, 3)).resolves.toBeUndefined();
    expect(call(fetchMock)[0]).toBe("/api/v2/workflows/7/restore");
    expect(call(fetchMock)[1].method).toBe("POST");
    expect(JSON.parse(call(fetchMock)[1].body as string)).toEqual({ vid: 3 });
  });

  it("clones a version and returns the new workflow id", async () => {
    const fetchMock = stubFetch(jsonResponse(42));
    const wid = await cloneVersion(3, 5);
    expect(call(fetchMock)[0]).toBe("/api/version/clone/3");
    expect(call(fetchMock)[1].method).toBe("POST");
    expect(JSON.parse(call(fetchMock)[1].body as string)).toEqual({ displayedVersionId: 5 });
    expect(wid).toBe(42);
  });

  it("uses the cloned version id as the displayed id when none is given", async () => {
    const fetchMock = stubFetch(jsonResponse(43));
    await cloneVersion(3);
    expect(JSON.parse(call(fetchMock)[1].body as string)).toEqual({ displayedVersionId: 3 });
  });
});

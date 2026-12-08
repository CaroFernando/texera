import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSession } from "../session";
import { jsonResponse } from "../test-utils";
import { getExecutionResults, getLatestExecution, getResultPage } from "./results";

function stubFetch(...responses: Response[]) {
  const fn = vi.fn(async () => responses.shift() ?? jsonResponse({}, 500));
  vi.stubGlobal("fetch", fn);
  return fn;
}

function requestedPath(fn: ReturnType<typeof stubFetch>, call = 0): string {
  return (fn.mock.calls[call] as unknown as [string])[0];
}

describe("results API", () => {
  beforeEach(() => {
    useSession.getState().signOut();
    vi.unstubAllGlobals();
  });

  describe("getLatestExecution", () => {
    it("reads the latest execution id of a workflow", async () => {
      const fn = stubFetch(jsonResponse({ eid: 42 }));
      await expect(getLatestExecution(7)).resolves.toEqual({ eid: 42 });
      expect(requestedPath(fn)).toBe("/api/results/workflows/7/latest-execution");
    });

    it("resolves to null when the workflow has never run (404)", async () => {
      stubFetch(jsonResponse({ message: "no execution" }, 404));
      await expect(getLatestExecution(7)).resolves.toBeNull();
    });

    it("rethrows other errors", async () => {
      stubFetch(jsonResponse({ message: "boom" }, 500));
      await expect(getLatestExecution(7)).rejects.toMatchObject({ status: 500 });
    });

    it("rejects a malformed body", async () => {
      stubFetch(jsonResponse({ eid: "42" }));
      await expect(getLatestExecution(7)).rejects.toMatchObject({ code: "invalid_response" });
    });
  });

  describe("getExecutionResults", () => {
    it("lists per-port results of an execution", async () => {
      const ports = [{ operatorId: "op-1", portIndex: 0, outputMode: "table", rowCount: 3 }];
      const fn = stubFetch(jsonResponse(ports));
      await expect(getExecutionResults(9)).resolves.toEqual(ports);
      expect(requestedPath(fn)).toBe("/api/results/executions/9");
    });

    it("accepts a missing outputMode", async () => {
      stubFetch(jsonResponse([{ operatorId: "op-1", portIndex: 0, rowCount: 0 }]));
      await expect(getExecutionResults(9)).resolves.toHaveLength(1);
    });
  });

  describe("getResultPage", () => {
    const page = { table: [{ a: 1 }], schema: [{ attributeName: "a", attributeType: "integer" }], rowCount: 1 };

    it("sends 1-based pageIndex, port and pageSize as query parameters", async () => {
      const fn = stubFetch(jsonResponse(page));
      await expect(getResultPage(9, "op-1", { pageIndex: 2, pageSize: 50 })).resolves.toEqual(page);
      const url = new URL(requestedPath(fn), "http://localhost");
      expect(url.pathname).toBe("/api/results/executions/9/operators/op-1/pages");
      expect(url.searchParams.get("port")).toBe("0");
      expect(url.searchParams.get("pageIndex")).toBe("2");
      expect(url.searchParams.get("pageSize")).toBe("50");
    });

    it("passes an explicit port", async () => {
      const fn = stubFetch(jsonResponse(page));
      await getResultPage(9, "op-1", { port: 1, pageIndex: 1, pageSize: 10 });
      expect(new URL(requestedPath(fn), "http://localhost").searchParams.get("port")).toBe("1");
    });

    it("encodes the operator id in the path", async () => {
      const fn = stubFetch(jsonResponse(page));
      await getResultPage(9, "a/b c", { pageIndex: 1, pageSize: 10 });
      expect(requestedPath(fn)).toContain("/operators/a%2Fb%20c/pages?");
    });

    it("rejects a page whose table is not an array of objects", async () => {
      stubFetch(jsonResponse({ table: "nope", schema: [], rowCount: 0 }));
      await expect(getResultPage(9, "op-1", { pageIndex: 1, pageSize: 10 })).rejects.toMatchObject({
        code: "invalid_response",
      });
    });
  });
});

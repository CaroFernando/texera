import { describe, expect, it } from "vitest";
import {
  createCuResolver,
  createRunExecutor,
  mapSyncResult,
  MAX_OPERATOR_RESULT_CELL_CHARS,
  MAX_OPERATOR_RESULT_CHARS,
} from "./executor";

const plan = {
  operators: [{ operatorID: "a", operatorType: "ScanSource" }],
  links: [],
  opsToViewResult: [],
  opsToReuseResult: [],
};
const input = {
  wid: 42,
  cuid: 7,
  executionName: "Texera agent run #1",
  logicalPlan: plan,
  targetOperatorIds: ["a"],
  timeoutSeconds: 300,
};
const TOKEN = "secret-token-123";

function jsonFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

describe("mapSyncResult", () => {
  it("maps operators and table results; success is completed", () => {
    const out = mapSyncResult({
      success: true,
      state: "Completed",
      operators: {
        a: {
          state: "Completed",
          inputTuples: 0,
          outputTuples: 2,
          resultMode: "table",
          result: [{ x: 1 }, { x: 2 }],
          totalRowCount: 2,
          truncated: false,
          warnings: ["careful"],
        },
      },
      compilationErrors: null,
      errors: null,
    });
    expect(out.status).toBe("completed");
    expect(out.operators.a).toMatchObject({
      state: "Completed",
      outputTuples: 2,
      totalRowCount: 2,
      warnings: ["careful"],
    });
    expect(out.results.a).toEqual({
      resultMode: "table",
      rows: [{ x: 1 }, { x: 2 }],
      totalRowCount: 2,
      truncated: false,
    });
  });

  it("compilation errors and engine errors become plain strings; failure without timeout is failed", () => {
    const out = mapSyncResult({
      success: false,
      state: "Failed",
      compilationErrors: { b: "missing column" },
      errors: ["worker crashed"],
    });
    expect(out.status).toBe("failed");
    expect(out.errors).toEqual(["b: missing column", "worker crashed"]);
  });

  it("a failure whose message says Timeout is timed_out", () => {
    expect(mapSyncResult({ success: false, state: "Killed", errors: ["Timeout after 300 seconds"] }).status).toBe(
      "timed_out",
    );
  });
});

describe("createRunExecutor", () => {
  it("posts the sync request as the user, with the result limits, to the unit's run endpoint", async () => {
    const { fetchImpl, calls } = jsonFetch(200, { success: true, state: "Completed", operators: {} });
    const exec = createRunExecutor({ endpoint: "http://cu.local:8085/", fetchImpl });
    const out = await exec.execute(input, TOKEN);
    expect(out.status).toBe("completed");
    expect(calls[0].url).toBe("http://cu.local:8085/api/execution/42/7/run");
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${TOKEN}`);
    const body = JSON.parse(calls[0].init.body as string);
    expect(body).toMatchObject({
      executionName: "Texera agent run #1",
      targetOperatorIds: ["a"],
      timeoutSeconds: 300,
      maxOperatorResultCharLimit: MAX_OPERATOR_RESULT_CHARS,
      maxOperatorResultCellCharLimit: MAX_OPERATOR_RESULT_CELL_CHARS,
    });
    expect(MAX_OPERATOR_RESULT_CHARS).toBe(20000);
    expect(MAX_OPERATOR_RESULT_CELL_CHARS).toBe(500);
  });

  it("replaces {cuid} in the endpoint per unit", async () => {
    const { fetchImpl, calls } = jsonFetch(200, { success: true, state: "Completed" });
    await createRunExecutor({ endpoint: "http://cu-{cuid}.local:8085", fetchImpl }).execute(input, TOKEN);
    expect(calls[0].url).toBe("http://cu-7.local:8085/api/execution/42/7/run");
  });

  it("an HTTP error is a failed run whose message has no token", async () => {
    const { fetchImpl } = jsonFetch(500, { message: `echo ${TOKEN}` });
    const out = await createRunExecutor({ endpoint: "http://cu", fetchImpl }).execute(input, TOKEN);
    expect(out.status).toBe("failed");
    expect(out.errors).toEqual(["The computing unit answered HTTP 500: echo [redacted]"]);
    expect(JSON.stringify(out)).not.toContain(TOKEN);
  });

  it("a network error is a failed run with a short message and no token", async () => {
    const fetchImpl = (async () => {
      throw new TypeError(`connect ECONNREFUSED with ${TOKEN}`);
    }) as unknown as typeof fetch;
    const out = await createRunExecutor({ endpoint: "http://cu", fetchImpl }).execute(input, TOKEN);
    expect(out.status).toBe("failed");
    expect(out.errors[0]).toContain("could not be reached");
    expect(JSON.stringify(out)).not.toContain(TOKEN);
  });

  it("the client deadline ends a hung call as timed_out (negative timeout makes the deadline immediate here)", async () => {
    const fetchImpl = ((_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      })) as unknown as typeof fetch;
    // Deadline = timeoutSeconds + 30s grace; -30 puts it at 0 ms so the test does not wait.
    const out = await createRunExecutor({ endpoint: "http://cu", fetchImpl }).execute(
      { ...input, timeoutSeconds: -30 },
      TOKEN,
    );
    expect(out.status).toBe("timed_out");
  });

  it("an abort from the caller is a failed run reported as cancelled", async () => {
    const fetchImpl = ((_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      })) as unknown as typeof fetch;
    const ctrl = new AbortController();
    const pending = createRunExecutor({ endpoint: "http://cu", fetchImpl }).execute(input, TOKEN, ctrl.signal);
    ctrl.abort();
    const out = await pending;
    expect(out).toMatchObject({ status: "failed", errors: ["Cancelled"] });
  });
});

describe("warehouse id in the sync request", () => {
  it("is sent when given and omitted otherwise", async () => {
    const withWh = jsonFetch(200, { success: true, state: "Completed" });
    await createRunExecutor({ endpoint: "http://cu", fetchImpl: withWh.fetchImpl }).execute(
      { ...input, warehouseId: 5 },
      TOKEN,
    );
    expect(JSON.parse(withWh.calls[0].init.body as string).warehouseId).toBe(5);
    const without = jsonFetch(200, { success: true, state: "Completed" });
    await createRunExecutor({ endpoint: "http://cu", fetchImpl: without.fetchImpl }).execute(input, TOKEN);
    expect(JSON.parse(without.calls[0].init.body as string)).not.toHaveProperty("warehouseId");
  });
});

describe("createCuResolver", () => {
  const units = (rows: { cuid: number; status: string; isOwner: boolean }[]) =>
    rows.map(r => ({
      computingUnit: { cuid: r.cuid, uid: 1, name: `cu${r.cuid}`, creationTime: 0, type: "local", uri: "" },
      status: r.status,
      isOwner: r.isOwner,
      accessPrivilege: "WRITE",
      ownerName: "x",
    }));

  it("a requested unit is used as is, without asking the managing service", async () => {
    const { fetchImpl, calls } = jsonFetch(200, []);
    expect(await createCuResolver({ endpoint: "http://cm", fetchImpl })(TOKEN, 9)).toBe(9);
    expect(calls).toHaveLength(0);
  });

  it("prefers the user's own running unit, then any running unit", async () => {
    const own = jsonFetch(
      200,
      units([
        { cuid: 1, status: "Running", isOwner: false },
        { cuid: 2, status: "Running", isOwner: true },
      ]),
    );
    expect(await createCuResolver({ endpoint: "http://cm", fetchImpl: own.fetchImpl })(TOKEN)).toBe(2);
    expect(own.calls[0].url).toBe("http://cm/api/computing-unit");
    const shared = jsonFetch(
      200,
      units([
        { cuid: 3, status: "Pending", isOwner: true },
        { cuid: 4, status: "Running", isOwner: false },
      ]),
    );
    expect(await createCuResolver({ endpoint: "http://cm", fetchImpl: shared.fetchImpl })(TOKEN)).toBe(4);
  });

  it("no running unit, a failed answer or an unreachable service give null", async () => {
    expect(
      await createCuResolver({
        endpoint: "http://cm",
        fetchImpl: jsonFetch(200, units([{ cuid: 1, status: "Pending", isOwner: true }])).fetchImpl,
      })(TOKEN),
    ).toBeNull();
    expect(
      await createCuResolver({ endpoint: "http://cm", fetchImpl: jsonFetch(500, {}).fetchImpl })(TOKEN),
    ).toBeNull();
    const down = (async () => {
      throw new TypeError("down");
    }) as unknown as typeof fetch;
    expect(await createCuResolver({ endpoint: "http://cm", fetchImpl: down })(TOKEN)).toBeNull();
  });
});

describe("engine error answers", () => {
  it("HTTP 401 means the approval expired", async () => {
    const { fetchImpl } = jsonFetch(401, { message: "expired" });
    const out = await createRunExecutor({ endpoint: "http://cu", fetchImpl }).execute(input, TOKEN);
    expect(out).toMatchObject({ status: "failed", errors: ["The approval expired; please approve again"] });
  });

  it("other error answers carry the engine's message, clipped to 300 characters and without the token", async () => {
    const long = `bad request for ${TOKEN} ${"x".repeat(500)}`;
    const { fetchImpl } = jsonFetch(400, { message: long });
    const out = await createRunExecutor({ endpoint: "http://cu", fetchImpl }).execute(input, TOKEN);
    expect(out.status).toBe("failed");
    const [message] = out.errors;
    expect(message.startsWith("The computing unit answered HTTP 400: bad request for [redacted] ")).toBe(true);
    expect(message).not.toContain(TOKEN);
    expect(message.length).toBeLessThanOrEqual("The computing unit answered HTTP 400: ".length + 300);
  });

  it("the first entry of an errors array is used when there is no message", async () => {
    const { fetchImpl } = jsonFetch(422, { errors: ["unknown operator b"] });
    const out = await createRunExecutor({ endpoint: "http://cu", fetchImpl }).execute(input, TOKEN);
    expect(out.errors).toEqual(["The computing unit answered HTTP 422: unknown operator b"]);
  });
});

import { describe, expect, it } from "vitest";
import { CATALOG_FIXTURE } from "../agent/fixtures";
import { createMetadataService } from "./metadata";

function fakeFetch(body: unknown = CATALOG_FIXTURE, status = 200) {
  const calls: string[] = [];
  const fetchImpl = (async (url: string | URL | Request) => {
    calls.push(String(url));
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

describe("createMetadataService", () => {
  it("fetches the operator metadata once and serves the cache until the ttl passes", async () => {
    const { fetchImpl, calls } = fakeFetch();
    let now = 0;
    const svc = createMetadataService("http://texera.test/", { fetchImpl, ttlMs: 1000, now: () => now });

    await svc.digest();
    await svc.search("filter");
    expect(calls).toEqual(["http://texera.test/api/resources/operator-metadata"]);

    now = 1500;
    await svc.schema("Filter");
    expect(calls).toHaveLength(2);
  });

  it("digest lists one line per operator, grouped and capped at 120 characters", async () => {
    const { fetchImpl } = fakeFetch();
    const svc = createMetadataService("http://texera.test", { fetchImpl });
    const lines = (await svc.digest()).split("\n");
    expect(lines).toEqual([
      "Utility: Filter (Filter) — Keep rows that match a predicate",
      "Python: PythonUDF (Python UDF) — Run custom Python code on rows",
    ]);
    expect(lines.every(l => l.length <= 120)).toBe(true);
  });

  it("digest clips long descriptions to 120 characters", async () => {
    const long = structuredClone(CATALOG_FIXTURE);
    long.operators[0].additionalMetadata.operatorDescription = "x".repeat(300);
    const svc = createMetadataService("http://texera.test", { fetchImpl: fakeFetch(long).fetchImpl });
    const [first] = (await svc.digest()).split("\n");
    expect(first).toHaveLength(120);
    expect(first.endsWith("…")).toBe(true);
  });

  it("search matches name, type and purpose, best match first, and returns nothing for a blank query", async () => {
    const svc = createMetadataService("http://texera.test", { fetchImpl: fakeFetch().fetchImpl });
    const hits = await svc.search("python");
    expect(hits.map(h => h.operatorType)).toEqual(["PythonUDF"]);
    expect((await svc.search("predicate")).map(h => h.operatorType)).toEqual(["Filter"]);
    expect(await svc.search("   ")).toEqual([]);
  });

  it("schema returns the operator schema or undefined for an unknown type", async () => {
    const svc = createMetadataService("http://texera.test", { fetchImpl: fakeFetch().fetchImpl });
    expect((await svc.schema("Filter"))?.additionalMetadata.userFriendlyName).toBe("Filter");
    expect(await svc.schema("Nope")).toBeUndefined();
  });

  it("serves the stale copy when a refresh fails, and throws when there is none", async () => {
    let now = 0;
    let fail = false;
    const fetchImpl = (async () => {
      if (fail) return new Response("boom", { status: 503 });
      return new Response(JSON.stringify(CATALOG_FIXTURE), { status: 200 });
    }) as typeof fetch;
    const svc = createMetadataService("http://texera.test", { fetchImpl, ttlMs: 10, now: () => now });
    await svc.digest();
    now = 100;
    fail = true;
    expect(await svc.search("filter")).toHaveLength(1);

    const cold = createMetadataService("http://texera.test", { fetchImpl });
    await expect(cold.digest()).rejects.toThrow("HTTP 503");
  });
});

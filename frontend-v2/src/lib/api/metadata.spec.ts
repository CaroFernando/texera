import { beforeEach, describe, expect, it, vi } from "vitest";
import { sampleMetadata } from "../../features/test-fixtures";
import { jsonResponse } from "../test-utils";
import { ApiError } from "./client";
import { getOperatorMetadata } from "./metadata";

describe("getOperatorMetadata", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("GETs the metadata endpoint and parses the real catalog", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(sampleMetadata()));
    vi.stubGlobal("fetch", fetchMock);

    const md = await getOperatorMetadata();

    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe("/api/resources/operator-metadata");
    expect(md.operators.map(o => o.operatorType)).toContain("CSVFileScan");
    expect(md.operators).toHaveLength(7);
    expect(md.groups.map(g => g.groupName)).toContain("Data Cleaning");
  });

  it("rejects a body that is not operator metadata with invalid_response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ operators: "nope" })),
    );

    const error = await getOperatorMetadata().catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 0, code: "invalid_response" });
  });

  it("surfaces a server failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ message: "down" }, 503)),
    );
    await expect(getOperatorMetadata()).rejects.toMatchObject({ status: 503, message: "down" });
  });
});

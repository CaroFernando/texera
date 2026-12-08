import { describe, expect, it } from "vitest";
import { createWarehouseResolver } from "./warehouse";

const TOKEN = "secret-token";

function fetchReturning(status: number, body: unknown) {
  const calls: { url: string; auth: string | undefined }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, auth: (init.headers as Record<string, string>).Authorization });
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

describe("createWarehouseResolver", () => {
  it("reads the status as the user and takes the first warehouse id", async () => {
    const { fetchImpl, calls } = fetchReturning(200, {
      enabled: true,
      warehouses: [
        { whid: 9, name: "main" },
        { whid: 12, name: "other" },
      ],
    });
    const status = await createWarehouseResolver({ endpoint: "http://dash/", fetchImpl })(TOKEN);
    expect(status).toEqual({ enabled: true, whid: 9 });
    expect(calls[0]).toEqual({ url: "http://dash/api/warehouse/status", auth: `Bearer ${TOKEN}` });
  });

  it("disabled deployments report enabled false and no warehouse", async () => {
    const { fetchImpl } = fetchReturning(200, { enabled: false, warehouses: [] });
    expect(await createWarehouseResolver({ endpoint: "http://dash", fetchImpl })(TOKEN)).toEqual({
      enabled: false,
      whid: null,
    });
  });

  it("enabled with no warehouse yet reports a null whid", async () => {
    const { fetchImpl } = fetchReturning(200, { enabled: true, warehouses: [] });
    expect(await createWarehouseResolver({ endpoint: "http://dash", fetchImpl })(TOKEN)).toEqual({
      enabled: true,
      whid: null,
    });
  });

  it("an HTTP error throws, without the token", async () => {
    const { fetchImpl } = fetchReturning(500, { message: TOKEN });
    const err = await createWarehouseResolver({ endpoint: "http://dash", fetchImpl })(TOKEN).then(
      () => null,
      (e: Error) => e,
    );
    expect(err).toBeInstanceOf(Error);
    expect(err?.message).toBe("warehouse status answered HTTP 500");
    expect(err?.message).not.toContain(TOKEN);
  });
});

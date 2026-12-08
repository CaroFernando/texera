import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSession } from "../session";
import { jsonResponse, makeToken } from "../test-utils";
import { getWarehouseStatus } from "./warehouses";

const warehouse = {
  whid: 4,
  name: "main",
  lakekeeperWarehouseName: "user-1-4",
  flavor: "s3",
  createdAtMillis: 1_000,
  ownerName: "alice",
  ownerAvatar: "",
};

describe("getWarehouseStatus", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    useSession.getState().signOut();
  });

  it("reads the status from /api/warehouse/status with the session token", async () => {
    useSession.getState().signIn(makeToken({ sub: "alice", userId: 1, exp: 4_000_000_000 }));
    const fn = vi.fn(async () => jsonResponse({ enabled: true, warehouses: [warehouse] }));
    vi.stubGlobal("fetch", fn);

    await expect(getWarehouseStatus()).resolves.toEqual({ enabled: true, warehouses: [warehouse] });
    const [path, init] = fn.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe("/api/warehouse/status");
    expect(new Headers(init.headers).get("authorization")).toMatch(/^Bearer /);
  });

  it("accepts a disabled deployment with no warehouses", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ enabled: false, warehouses: [] })),
    );
    await expect(getWarehouseStatus()).resolves.toEqual({ enabled: false, warehouses: [] });
  });

  it("rejects a malformed warehouse entry", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ enabled: true, warehouses: [{ name: "x" }] })),
    );
    await expect(getWarehouseStatus()).rejects.toMatchObject({ code: "invalid_response" });
  });

  it("accepts null display fields from Texera (e.g. no avatar)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              enabled: true,
              warehouses: [
                {
                  whid: 3,
                  name: "w",
                  lakekeeperWarehouseName: "user-1-3",
                  flavor: "local",
                  createdAtMillis: 1,
                  ownerName: "texera",
                  ownerAvatar: null,
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
      ),
    );
    const status = await getWarehouseStatus();
    expect(status.warehouses[0].whid).toBe(3);
  });
});

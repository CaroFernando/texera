import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSession } from "../session";
import { jsonResponse, makeToken } from "../test-utils";
import { listComputingUnits } from "./computing-units";

const token = makeToken({ sub: "alice", userId: 1, exp: 4_000_000_000 });

const unit = {
  computingUnit: { cuid: 3, uid: 1, name: "local", creationTime: 1_000, type: "local", uri: "http://localhost:8085" },
  status: "Running",
  isOwner: true,
  accessPrivilege: "WRITE",
  ownerName: "alice",
};

describe("listComputingUnits", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    useSession.getState().signOut();
  });

  it("lists the units the user can see", async () => {
    useSession.getState().signIn(token);
    const fn = vi.fn(async () => jsonResponse([unit]));
    vi.stubGlobal("fetch", fn);

    await expect(listComputingUnits()).resolves.toEqual([unit]);
    expect((fn.mock.calls[0] as unknown as [string])[0]).toBe("/api/computing-unit");
  });

  it("rejects units with an unknown status", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse([{ ...unit, status: "Sleeping" }])),
    );
    await expect(listComputingUnits()).rejects.toMatchObject({ code: "invalid_response" });
  });

  it("returns an empty list when the user has no units", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse([])),
    );
    await expect(listComputingUnits()).resolves.toEqual([]);
  });
});

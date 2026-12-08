import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { jsonResponse } from "../../lib/test-utils";
import {
  pickWarehouse,
  readStoredWarehouse,
  selectedWarehouseKey,
  useSelectedWarehouse,
  writeStoredWarehouse,
} from "./use-warehouse";

const wh = (whid: number, name = `wh-${whid}`) => ({
  whid,
  name,
  lakekeeperWarehouseName: `user-1-${whid}`,
  flavor: "s3",
  createdAtMillis: 1,
  ownerName: "alice",
  ownerAvatar: "",
});

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("warehouse storage", () => {
  beforeEach(() => localStorage.clear());

  it("keys the choice by user", () => {
    expect(selectedWarehouseKey(1)).toBe("tx2.whid.1");
  });

  it("round-trips a stored id per user", () => {
    writeStoredWarehouse(1, 4);
    expect(localStorage.getItem("tx2.whid.1")).toBe("4");
    expect(readStoredWarehouse(1)).toBe(4);
    expect(readStoredWarehouse(2)).toBeNull();
  });

  it.each(["abc", "-1", "1.5", ""])("ignores the invalid stored value %j", raw => {
    localStorage.setItem("tx2.whid.1", raw);
    expect(readStoredWarehouse(1)).toBeNull();
  });

  it("does not throw when storage is unavailable", () => {
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    expect(() => writeStoredWarehouse(1, 2)).not.toThrow();
    spy.mockRestore();
  });
});

describe("pickWarehouse", () => {
  const list = [wh(4), wh(7)];

  it("keeps the stored warehouse when it is still listed", () => {
    expect(pickWarehouse(list, 7)).toBe(7);
  });

  it("defaults to the first warehouse when nothing is stored or the stored one is gone", () => {
    expect(pickWarehouse(list, null)).toBe(4);
    expect(pickWarehouse(list, 99)).toBe(4);
  });

  it("returns null when the user has no warehouses", () => {
    expect(pickWarehouse([], null)).toBeNull();
  });

  it("uses the stored id while the list is still loading", () => {
    expect(pickWarehouse(undefined, 7)).toBe(7);
    expect(pickWarehouse(undefined, null)).toBeNull();
  });
});

describe("useSelectedWarehouse", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ enabled: true, warehouses: [wh(4), wh(7)] })),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("loads the list, reports enabled, and defaults to the first warehouse", async () => {
    const { result } = renderHook(() => useSelectedWarehouse(1), { wrapper });
    await waitFor(() => expect(result.current.warehouses).toHaveLength(2));
    expect(result.current.enabled).toBe(true);
    expect(result.current.whid).toBe(4);
  });

  it("persists a selection per user", async () => {
    const { result } = renderHook(() => useSelectedWarehouse(1), { wrapper });
    await waitFor(() => expect(result.current.warehouses).toHaveLength(2));
    act(() => result.current.select(7));
    expect(result.current.whid).toBe(7);
    expect(localStorage.getItem("tx2.whid.1")).toBe("7");
  });

  it("restores a stored selection on mount", async () => {
    localStorage.setItem("tx2.whid.1", "7");
    const { result } = renderHook(() => useSelectedWarehouse(1), { wrapper });
    await waitFor(() => expect(result.current.warehouses).toHaveLength(2));
    expect(result.current.whid).toBe(7);
  });

  it("reports no warehouse and enabled=false when the deployment has them turned off", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ enabled: false, warehouses: [] })),
    );
    const { result } = renderHook(() => useSelectedWarehouse(1), { wrapper });
    await waitFor(() => expect(result.current.enabled).toBe(false));
    expect(result.current.whid).toBeNull();
  });

  it("exposes a load error and no warehouse", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ message: "down" }, 500)),
    );
    const { result } = renderHook(() => useSelectedWarehouse(1), { wrapper });
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.whid).toBeNull();
    expect(result.current.enabled).toBeUndefined();
  });
});

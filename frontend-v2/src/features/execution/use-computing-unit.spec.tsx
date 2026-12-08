import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { DashboardComputingUnit } from "@texera-v2/protocol";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { jsonResponse } from "../../lib/test-utils";
import {
  pickComputingUnit,
  readStoredComputingUnit,
  selectedComputingUnitKey,
  useSelectedComputingUnit,
  writeStoredComputingUnit,
} from "./use-computing-unit";

const unit = (cuid: number, status: DashboardComputingUnit["status"]): DashboardComputingUnit => ({
  computingUnit: { cuid, uid: 1, name: `cu-${cuid}`, creationTime: 1, type: "local", uri: "u" },
  status,
  isOwner: true,
  accessPrivilege: "WRITE",
  ownerName: "alice",
});

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("selection storage", () => {
  beforeEach(() => localStorage.clear());

  it("keys the choice by user and workflow", () => {
    expect(selectedComputingUnitKey(1, 5)).toBe("tx2.cuid.1.5");
  });

  it("round-trips a stored id per user and workflow", () => {
    writeStoredComputingUnit(1, 5, 9);
    expect(localStorage.getItem("tx2.cuid.1.5")).toBe("9");
    expect(readStoredComputingUnit(1, 5)).toBe(9);
    expect(readStoredComputingUnit(2, 5)).toBeNull();
    expect(readStoredComputingUnit(1, 6)).toBeNull();
  });

  it.each(["abc", "-1", "0", "1.5", ""])("ignores the invalid stored value %j", raw => {
    localStorage.setItem("tx2.cuid.1.5", raw);
    expect(readStoredComputingUnit(1, 5)).toBeNull();
  });

  it("does not throw when storage is unavailable", () => {
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    expect(() => writeStoredComputingUnit(1, 5, 2)).not.toThrow();
    spy.mockRestore();
  });
});

describe("pickComputingUnit", () => {
  const units = [unit(1, "Pending"), unit(2, "Running"), unit(3, "Running")];

  it("keeps the stored unit when it is still listed, even if not the first running one", () => {
    expect(pickComputingUnit(units, 3)).toBe(3);
  });

  it("falls back to the first Running unit when nothing is stored", () => {
    expect(pickComputingUnit(units, null)).toBe(2);
  });

  it("falls back to the first Running unit when the stored one is gone", () => {
    expect(pickComputingUnit(units, 42)).toBe(2);
  });

  it("returns null when no unit is running", () => {
    expect(pickComputingUnit([unit(1, "Failed")], null)).toBeNull();
    expect(pickComputingUnit([], null)).toBeNull();
  });

  it("uses the stored id while the list is still loading", () => {
    expect(pickComputingUnit(undefined, 7)).toBe(7);
    expect(pickComputingUnit(undefined, null)).toBeNull();
  });
});

describe("useSelectedComputingUnit", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse([unit(1, "Pending"), unit(2, "Running"), unit(3, "Running")])),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("defaults to the first Running unit when nothing was picked", async () => {
    const { result } = renderHook(() => useSelectedComputingUnit(5, 1), { wrapper });
    await waitFor(() => expect(result.current.units).toHaveLength(3));
    expect(result.current.cuid).toBe(2);
  });

  it("persists a selection under the user and workflow key", async () => {
    const { result } = renderHook(() => useSelectedComputingUnit(5, 1), { wrapper });
    await waitFor(() => expect(result.current.units).toHaveLength(3));
    act(() => result.current.select(3));
    expect(result.current.cuid).toBe(3);
    expect(localStorage.getItem("tx2.cuid.1.5")).toBe("3");
  });

  it("restores the stored selection on mount", async () => {
    localStorage.setItem("tx2.cuid.1.5", "3");
    const { result } = renderHook(() => useSelectedComputingUnit(5, 1), { wrapper });
    await waitFor(() => expect(result.current.units).toHaveLength(3));
    expect(result.current.cuid).toBe(3);
  });

  it("does not share a selection across workflows", async () => {
    localStorage.setItem("tx2.cuid.1.5", "3");
    const { result } = renderHook(() => useSelectedComputingUnit(6, 1), { wrapper });
    await waitFor(() => expect(result.current.units).toHaveLength(3));
    expect(result.current.cuid).toBe(2);
  });

  it("exposes a load error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ message: "down" }, 500)),
    );
    const { result } = renderHook(() => useSelectedComputingUnit(5, 1), { wrapper });
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.cuid).toBeNull();
  });
});

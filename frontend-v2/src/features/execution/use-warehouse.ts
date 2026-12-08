import { useQuery } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { getWarehouseStatus, type Warehouse } from "../../lib/api/warehouses";

export const warehouseStatusQueryKey = ["v2", "warehouse-status"] as const;

/** localStorage key of the warehouse a user picked for runs. */
export const selectedWarehouseKey = (uid: number) => `tx2.whid.${uid}`;

/** The stored warehouse id, or null when nothing (or something unreadable) is stored. */
export function readStoredWarehouse(uid: number): number | null {
  try {
    const raw = window.localStorage.getItem(selectedWarehouseKey(uid));
    if (raw === null) return null;
    const whid = Number(raw);
    return Number.isInteger(whid) && whid > 0 ? whid : null;
  } catch {
    return null;
  }
}

export function writeStoredWarehouse(uid: number, whid: number): void {
  try {
    window.localStorage.setItem(selectedWarehouseKey(uid), String(whid));
  } catch {
    // Storage unavailable: the choice lasts for this page only.
  }
}

/**
 * The warehouse to run with: the stored choice when it is still one of the user's warehouses, otherwise the first
 * one, otherwise null. While the list has not loaded, the stored choice is used as-is.
 */
export function pickWarehouse(warehouses: Warehouse[] | undefined, stored: number | null): number | null {
  if (warehouses === undefined) return stored;
  if (stored !== null && warehouses.some(w => w.whid === stored)) return stored;
  return warehouses[0]?.whid ?? null;
}

export function useWarehouseStatus() {
  return useQuery({ queryKey: warehouseStatusQueryKey, queryFn: getWarehouseStatus });
}

/**
 * The warehouse a user runs workflows with, persisted per user. `enabled` is the deployment flag: when true a run
 * needs a warehouse (`whid` must be non-null).
 */
export function useSelectedWarehouse(uid: number) {
  const status = useWarehouseStatus();
  const key = selectedWarehouseKey(uid);
  const [picked, setPicked] = useState<{ key: string; whid: number | null }>(() => ({
    key,
    whid: readStoredWarehouse(uid),
  }));
  const stored = picked.key === key ? picked.whid : readStoredWarehouse(uid);
  const warehouses = status.data?.warehouses;
  const whid = pickWarehouse(warehouses, stored);

  const select = useCallback(
    (next: number) => {
      setPicked({ key, whid: next });
      writeStoredWarehouse(uid, next);
    },
    [key, uid],
  );

  return {
    /** The warehouse id runs use, or null when none is available. */
    whid,
    warehouses: warehouses ?? [],
    /** Whether this deployment uses per-user warehouses (undefined until the status loads). */
    enabled: status.data?.enabled,
    isLoading: status.isLoading,
    error: status.error,
    select,
  };
}

import type { DashboardComputingUnit } from "@texera-v2/protocol";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { listComputingUnits } from "../../lib/api/computing-units";

export const computingUnitsQueryKey = ["v2", "computing-units"] as const;

/** localStorage key of the computing unit a user picked for a workflow. */
export const selectedComputingUnitKey = (uid: number, wid: number) => `tx2.cuid.${uid}.${wid}`;

/** The stored computing unit id, or null when nothing (or something unreadable) is stored. */
export function readStoredComputingUnit(uid: number, wid: number): number | null {
  try {
    const raw = window.localStorage.getItem(selectedComputingUnitKey(uid, wid));
    if (raw === null) return null;
    const cuid = Number(raw);
    return Number.isInteger(cuid) && cuid > 0 ? cuid : null;
  } catch {
    return null;
  }
}

export function writeStoredComputingUnit(uid: number, wid: number, cuid: number): void {
  try {
    window.localStorage.setItem(selectedComputingUnitKey(uid, wid), String(cuid));
  } catch {
    // Storage can be unavailable (private mode, blocked site data); the selection then lasts for this page only.
  }
}

/**
 * The computing unit to use: the stored choice when it is still among the user's units, otherwise the first
 * Running unit, otherwise null. While the unit list has not loaded, the stored choice is used as-is.
 */
export function pickComputingUnit(units: DashboardComputingUnit[] | undefined, stored: number | null): number | null {
  if (units === undefined) return stored;
  if (stored !== null && units.some(u => u.computingUnit.cuid === stored)) return stored;
  const running = units.find(u => u.status === "Running");
  return running ? running.computingUnit.cuid : null;
}

export function useComputingUnits() {
  return useQuery({ queryKey: computingUnitsQueryKey, queryFn: listComputingUnits });
}

/**
 * The computing unit selected for a workflow by a user, persisted per user and workflow. Defaults to the first
 * Running unit when nothing was picked (or the picked unit is gone).
 */
export function useSelectedComputingUnit(wid: number, uid: number) {
  const units = useComputingUnits();
  const key = selectedComputingUnitKey(uid, wid);
  // Keyed by storage key so switching workflow or user re-reads the stored choice.
  const [picked, setPicked] = useState<{ key: string; cuid: number | null }>(() => ({
    key,
    cuid: readStoredComputingUnit(uid, wid),
  }));
  const stored = picked.key === key ? picked.cuid : readStoredComputingUnit(uid, wid);
  const cuid = pickComputingUnit(units.data, stored);

  const select = useCallback(
    (next: number) => {
      setPicked({ key, cuid: next });
      writeStoredComputingUnit(uid, wid, next);
    },
    [key, uid, wid],
  );

  return {
    /** The effective computing unit id, or null when none is usable. */
    cuid,
    units: units.data ?? [],
    isLoading: units.isLoading,
    error: units.error,
    select,
  };
}

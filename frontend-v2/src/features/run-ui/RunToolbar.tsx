import type { DashboardComputingUnit, ExecutionState } from "@texera-v2/protocol";
import { Pause, Play, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { Spinner } from "@/components/ui/spinner";
import { formatElapsed } from "./format";

export interface RunToolbarProps {
  units: DashboardComputingUnit[];
  cuid: number | null;
  onSelectUnit: (cuid: number) => void;
  state: ExecutionState;
  connection: "connecting" | "connected" | "closed";
  canRun: boolean;
  /** Elapsed time of the current or last execution, in ms. */
  durationMs: number;
  onRun: () => void;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  unitsLoading?: boolean;
  noUnitsHint?: string;
}

const ACTIVE: ExecutionState[] = ["Initializing", "Running", "Recovering", "Resuming", "Pausing"];

const STATUS_DOT: Record<DashboardComputingUnit["status"], string> = {
  Running: "bg-ok",
  Pending: "bg-warn",
  Failed: "bg-err",
  Unknown: "bg-ink-3",
  Terminating: "bg-ink-3",
};

/** Compact run bar: computing unit picker, Run / Pause / Resume / Stop, state and elapsed time. */
export function RunToolbar({
  units,
  cuid,
  onSelectUnit,
  state,
  connection,
  canRun,
  durationMs,
  onRun,
  onPause,
  onResume,
  onStop,
  unitsLoading = false,
  noUnitsHint = "No computing unit available",
}: RunToolbarProps) {
  const selected = units.find(u => u.computingUnit.cuid === cuid);
  const active = ACTIVE.includes(state);
  const paused = state === "Paused";
  const busyTransition = state === "Pausing" || state === "Resuming";
  const showElapsed = state !== "Uninitialized";

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-full border border-line bg-surface px-2 py-1 text-[12px] text-ink shadow-sm">
      {units.length > 0 ? (
        <label className="flex items-center gap-1.5 text-ink-2">
          <span aria-hidden="true" className={cn("size-2 rounded-full", STATUS_DOT[selected?.status ?? "Unknown"])} />
          <span className="sr-only">Computing unit</span>
          <select
            aria-label="Computing unit"
            value={cuid ?? ""}
            onChange={e => onSelectUnit(Number(e.target.value))}
            disabled={active}
            className="max-w-[180px] rounded-md border border-line bg-transparent px-1 py-0.5 text-[12px] text-ink"
          >
            {cuid === null && <option value="">Choose a unit</option>}
            {units.map(u => (
              <option key={u.computingUnit.cuid} value={u.computingUnit.cuid}>
                {`${u.computingUnit.name} · ${u.status}`}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <span className="text-ink-3">{unitsLoading ? "Loading units…" : noUnitsHint}</span>
      )}

      {paused || busyTransition || active ? null : (
        <Button variant="primary" size="sm" onClick={onRun} disabled={!canRun || cuid === null}>
          <Play size={13} /> Run
        </Button>
      )}
      {active && !paused && (
        <Button size="sm" onClick={onPause} disabled={busyTransition || state !== "Running"}>
          <Pause size={13} /> Pause
        </Button>
      )}
      {paused && (
        <Button variant="primary" size="sm" onClick={onResume}>
          <Play size={13} /> Resume
        </Button>
      )}
      {(active || paused) && (
        <Button size="sm" variant="danger" onClick={onStop}>
          <Square size={11} /> Stop
        </Button>
      )}
      {busyTransition && <Spinner size={12} label={state} />}

      {showElapsed && (
        <span className="flex items-center gap-1.5 text-ink-2" aria-live="polite">
          <span>{state}</span>
          <span className="font-mono tabular-nums">{formatElapsed(durationMs)}</span>
        </span>
      )}

      {connection !== "connected" && (
        <span role="status" className="text-warn">
          {connection === "connecting" ? "Connecting…" : "Disconnected from the computing unit. Reconnecting…"}
        </span>
      )}
    </div>
  );
}

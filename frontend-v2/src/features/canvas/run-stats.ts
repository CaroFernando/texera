/** Run statistics shown on the canvas (presentational; the lead wires the data). */
export type RunSource = "you" | "agent";

export interface RunStat {
  /** Texera operator state, e.g. "RUNNING", "COMPLETED", "PAUSED", "FAILED", "UNINITIALIZED". */
  state: string;
  rowsIn: number;
  rowsOut: number;
  error?: string | null;
  source: RunSource;
}

export type RunStats = Record<string, RunStat>;

/** Visual state of an operator after a run. "idle" = no stats (or uninitialized). */
export type RunTone = "running" | "completed" | "error" | "paused" | "idle";

export interface RunBadge {
  tone: RunTone;
  /** "1,204 → 87 rows" */
  chip: string;
  state: string;
  error: string | null;
  source: RunSource;
}

export function runTone(stat: RunStat): RunTone {
  if (stat.error) return "error";
  switch (stat.state.trim().toUpperCase()) {
    case "RUNNING":
      return "running";
    case "COMPLETED":
      return "completed";
    case "FAILED":
    case "ERROR":
      return "error";
    case "PAUSED":
      return "paused";
    default:
      return "idle";
  }
}

/**
 * Row counts: exact with grouping below 10,000 ("1,204"), compact above ("12.3k", "3.4M", "1.2B").
 */
export function formatRowCount(n: number): string {
  const v = Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
  if (v < 10_000) return v.toLocaleString("en-US");
  const units: [number, string][] = [
    [1e9, "B"],
    [1e6, "M"],
    [1e3, "k"],
  ];
  for (const [size, suffix] of units) {
    if (v >= size) return `${(v / size).toFixed(1).replace(/\.0$/, "")}${suffix}`;
  }
  return v.toLocaleString("en-US");
}

/** "1,204 → 87 rows" */
export function statChip(stat: RunStat): string {
  return `${formatRowCount(stat.rowsIn)} → ${formatRowCount(stat.rowsOut)} rows`;
}

export function toRunBadge(stat: RunStat): RunBadge {
  return {
    tone: runTone(stat),
    chip: statChip(stat),
    state: stat.state,
    error: stat.error ?? null,
    source: stat.source,
  };
}

/**
 * Edge props for a link out of an operator with `upstream` stats: the label is its output rows
 * (once running or completed); dashes move while a run is in flight.
 */
export function runEdgeProps(
  upstream: RunStat | undefined,
  runInFlight: boolean,
): {
  animated: boolean;
  label?: string;
  labelStyle?: Record<string, string | number>;
  labelBgStyle?: Record<string, string>;
  labelBgPadding?: [number, number];
  labelBgBorderRadius?: number;
} {
  const label = edgeRowLabel(upstream);
  if (!label) return { animated: runInFlight };
  return {
    animated: runInFlight,
    label,
    labelStyle: { fontFamily: "var(--font-mono)", fontSize: 10, fill: "var(--color-ink-2)" },
    labelBgStyle: { fill: "var(--color-surface)" },
    labelBgPadding: [4, 2],
    labelBgBorderRadius: 4,
  };
}

/** Label for a link: the upstream operator's output rows, shown once it is running or completed. */
export function edgeRowLabel(upstream: RunStat | undefined): string | undefined {
  if (!upstream) return undefined;
  const tone = runTone(upstream);
  if (tone !== "running" && tone !== "completed") return undefined;
  return `${formatRowCount(upstream.rowsOut)} rows`;
}

import type { DatasetFileNode } from "@/lib/api/datasets";

const UNITS = ["B", "KB", "MB", "GB", "TB"] as const;

/** Human-readable byte count; "—" for unknown sizes. */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || bytes <= 0) return "—";
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${unit === 0 ? value : value.toFixed(1)} ${UNITS[unit]}`;
}

export interface FlatFile {
  /** Path relative to the version root, without a leading slash. */
  path: string;
  size: number | null;
}

/** Every file under `nodes`, depth first, with its path relative to the version root. */
export function flattenFiles(nodes: readonly DatasetFileNode[], prefix = ""): FlatFile[] {
  return nodes.flatMap(node => {
    const path = prefix ? `${prefix}/${node.name}` : node.name;
    if (node.type === "directory") return flattenFiles(node.children ?? [], path);
    return [{ path, size: node.size ?? null }];
  });
}

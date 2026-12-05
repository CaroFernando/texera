import { useEffect, useSyncExternalStore } from "react";
import { queryClientDefaults } from "../queries";

// A minimal fetch cache for the E/F variants, which compare UI kits only and so
// leave TanStack Query out. It takes the same { queryKey, queryFn } objects as
// shared/queries.ts and covers what the landing page needs: dedupe by key,
// staleTime, prefetch from a route loader, and reading cached results by prefix.

type Opts<T> = {
  queryKey: readonly unknown[];
  queryFn: (ctx: { signal: AbortSignal }) => Promise<T>;
  staleTime?: number;
  enabled?: boolean;
};
type Entry = { data?: unknown; error?: Error; at: number; pending?: Promise<void> };
export type DataResult<T> = { data: T | undefined; error: Error | undefined; isPending: boolean };

const cache = new Map<string, Entry>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(l => l());
const keyOf = (key: readonly unknown[]) => JSON.stringify(key);

function load<T>(opts: Opts<T>): void {
  const k = keyOf(opts.queryKey);
  const hit = cache.get(k);
  const staleTime = opts.staleTime ?? queryClientDefaults.queries.staleTime;
  if (hit?.pending || (hit && !hit.error && Date.now() - hit.at < staleTime)) return;
  const run = (attempt: number): Promise<void> =>
    opts.queryFn({ signal: new AbortController().signal }).then(
      data => void cache.set(k, { data, at: Date.now() }),
      (error: Error) =>
        attempt < queryClientDefaults.queries.retry ? run(attempt + 1) : void cache.set(k, { ...hit, error, at: Date.now() })
    );
  cache.set(k, { ...hit, error: undefined, at: hit?.at ?? 0, pending: run(0).finally(notify) });
}

/** Starts a fetch without waiting for it (route loaders). */
export const prefetch = <T>(opts: Opts<T>) => load(opts);

/** Cached results whose key starts with `prefix`, shaped like getQueriesData. */
export function getCachedData(prefix: readonly unknown[]): [readonly unknown[], unknown][] {
  const p = keyOf(prefix).slice(0, -1);
  return [...cache].filter(([k, e]) => k.startsWith(p) && e.data !== undefined).map(([k, e]) => [JSON.parse(k), e.data]);
}

export function useData<T>(opts: Opts<T>): DataResult<T> {
  const k = keyOf(opts.queryKey);
  const enabled = opts.enabled ?? true;
  const entry = useSyncExternalStore(
    l => (listeners.add(l), () => void listeners.delete(l)),
    () => cache.get(k)
  );
  useEffect(() => {
    if (enabled) load(opts);
    // opts is a fresh object each render; the key identifies it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [k, enabled]);
  return { data: entry?.data as T | undefined, error: entry?.error, isPending: entry?.data === undefined && !entry?.error };
}

/** What the run needs from the warehouse feature: whether it is on, and the warehouse runs write into. */
export interface WarehouseStatus {
  enabled: boolean;
  /** The caller's first warehouse, or null when they have none. */
  whid: number | null;
}

export type WarehouseResolver = (token: string) => Promise<WarehouseStatus>;

/** Shape of WarehouseResource.WarehouseStatus (GET /api/warehouse/status). Only what the run needs is read. */
interface WireWarehouseStatus {
  enabled: boolean;
  warehouses?: { whid: number }[];
}

/**
 * Reads GET {endpoint}/api/warehouse/status as the running user. Throws when the dashboard cannot be read, so the run
 * fails with a retryable message instead of running without a warehouse.
 */
export function createWarehouseResolver(opts: { endpoint: string; fetchImpl?: typeof fetch }): WarehouseResolver {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const base = opts.endpoint.replace(/\/+$/, "");
  return async token => {
    const res = await fetchImpl(`${base}/api/warehouse/status`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`warehouse status answered HTTP ${res.status}`);
    const body = (await res.json()) as WireWarehouseStatus;
    return { enabled: body.enabled === true, whid: body.warehouses?.[0]?.whid ?? null };
  };
}

import { OperatorMetadataSchema, type OperatorMetadata, type OperatorSchema } from "@texera-v2/protocol";

export interface OperatorSummary {
  operatorType: string;
  name: string;
  group: string;
  description: string;
}

export interface MetadataService {
  /** One compact line per operator: "Group: Type (Friendly name) — description". */
  digest(): Promise<string>;
  /** Operators whose type, name, group or description match the query, best matches first. */
  search(query: string, limit?: number): Promise<OperatorSummary[]>;
  /** Full operator schema (JSON schema, ports), or undefined for an unknown type. */
  schema(operatorType: string): Promise<OperatorSchema | undefined>;
}

export interface MetadataOptions {
  ttlMs?: number;
  now?: () => number;
  fetchImpl?: typeof fetch;
}

export const DIGEST_LINE_CHARS = 120;

const clip = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);

function summaryOf(op: OperatorSchema): OperatorSummary {
  return {
    operatorType: op.operatorType,
    name: op.additionalMetadata.userFriendlyName,
    group: op.additionalMetadata.operatorGroupName,
    description: op.additionalMetadata.operatorDescription ?? "",
  };
}

/**
 * Operator catalog from texera-web (GET /api/resources/operator-metadata, no auth), cached for `ttlMs`.
 * A failed refresh serves the stale copy when there is one; otherwise the error propagates.
 */
export function createMetadataService(baseUrl: string, opts: MetadataOptions = {}): MetadataService {
  const ttlMs = opts.ttlMs ?? 600_000;
  const now = opts.now ?? Date.now;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const base = baseUrl.replace(/\/+$/, "");
  let cache: { at: number; data: OperatorMetadata } | null = null;
  let inflight: Promise<OperatorMetadata> | null = null;

  async function fetchMetadata(): Promise<OperatorMetadata> {
    const res = await fetchImpl(`${base}/api/resources/operator-metadata`, { headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error(`operator metadata request failed with HTTP ${res.status}`);
    return OperatorMetadataSchema.parse(await res.json());
  }

  async function load(): Promise<OperatorMetadata> {
    if (cache && now() - cache.at < ttlMs) return cache.data;
    inflight ??= fetchMetadata()
      .then(data => {
        cache = { at: now(), data };
        return data;
      })
      .finally(() => {
        inflight = null;
      });
    try {
      return await inflight;
    } catch (err) {
      if (cache) return cache.data;
      throw err;
    }
  }

  return {
    async digest() {
      const { operators } = await load();
      const lines = operators.map(op => {
        const s = summaryOf(op);
        const text = `${s.group}: ${s.operatorType} (${s.name}) — ${s.description}`;
        return clip(text, DIGEST_LINE_CHARS);
      });
      return lines.join("\n");
    },

    async search(query, limit = 15) {
      const q = query.trim().toLowerCase();
      if (q === "") return [];
      const { operators } = await load();
      const scored: { score: number; summary: OperatorSummary }[] = [];
      for (const op of operators) {
        const s = summaryOf(op);
        const score =
          (s.name.toLowerCase().includes(q) ? 3 : 0) +
          (s.operatorType.toLowerCase().includes(q) ? 2 : 0) +
          (s.group.toLowerCase().includes(q) || s.description.toLowerCase().includes(q) ? 1 : 0);
        if (score > 0) scored.push({ score, summary: s });
      }
      scored.sort((a, b) => b.score - a.score || a.summary.name.localeCompare(b.summary.name));
      return scored.slice(0, limit).map(x => x.summary);
    },

    async schema(operatorType) {
      const { operators } = await load();
      return operators.find(op => op.operatorType === operatorType);
    },
  };
}

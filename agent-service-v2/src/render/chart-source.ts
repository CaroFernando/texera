import type { RunRepo } from "../runs/repo";
import type { ChartSource } from "./port";

/** An agent run this recent wins over the person's canvas run. Older agent runs yield to a canvas run that has a chart. */
export const AGENT_RUN_FRESH_MS = 10 * 60 * 1000;

const HTML_COLUMN = "html-content";

/** The chart HTML in the first row of a visualization result, or null. */
const htmlOf = (rows: Record<string, unknown>[] | undefined): string | null => {
  const html = rows?.[0]?.[HTML_COLUMN];
  return typeof html === "string" && html.length > 0 ? html : null;
};

export interface ChartSourceDeps {
  runRepo: Pick<RunRepo, "listForWid">;
  /** Result service base URL (RESULT_SERVICE_ENDPOINT, default http://localhost:9102). */
  resultsEndpoint?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

/**
 * The newest chart for an operator. Candidates: the newest completed agent run whose results hold the operator's
 * visualization, and the person's latest execution on the canvas (result service). The agent run wins while it is
 * fresh (AGENT_RUN_FRESH_MS); otherwise the canvas run wins when it has a chart; otherwise the agent run, if any.
 * The canvas run has no end time in the result service, so its `finishedAt` is null.
 */
export function createChartSource(deps: ChartSourceDeps): ChartSource {
  const base = (deps.resultsEndpoint ?? process.env.RESULT_SERVICE_ENDPOINT ?? "http://localhost:9102").replace(
    /\/+$/,
    "",
  );
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now;

  async function canvasChart(wid: number, operatorId: string, token: string) {
    const headers = { Authorization: `Bearer ${token}` };
    const latest = await fetchImpl(`${base}/api/results/workflows/${wid}/latest-execution`, { headers });
    if (!latest.ok) return null;
    const { eid } = (await latest.json()) as { eid: number };
    const query = "port=0&pageIndex=1&pageSize=1";
    const page = await fetchImpl(
      `${base}/api/results/executions/${eid}/operators/${encodeURIComponent(operatorId)}/pages?${query}`,
      { headers },
    );
    if (!page.ok) return null;
    const html = htmlOf(((await page.json()) as { table?: Record<string, unknown>[] }).table);
    return html === null ? null : { html, from: "run" as const, label: "Run on the canvas", finishedAt: null };
  }

  return {
    async latestChart(wid, operatorId, token) {
      const agentRuns = (await deps.runRepo.listForWid(wid))
        .filter(r => r.status === "completed" && r.endedAt !== null)
        // A truncated stored result may have lost the chart's HTML: the canvas result is the better source then.
        .map(r => {
          const stored = r.results?.[operatorId];
          return { run: r, html: stored && !stored.truncated ? htmlOf(stored.rows) : null };
        })
        .filter((x): x is { run: typeof x.run; html: string } => x.html !== null)
        .sort((a, b) => Date.parse(b.run.endedAt!) - Date.parse(a.run.endedAt!));
      const newest = agentRuns[0];
      const agent = newest
        ? {
            html: newest.html,
            from: "agent-run" as const,
            label: `Texera agent run #${newest.run.number}`,
            finishedAt: newest.run.endedAt,
          }
        : null;

      if (agent && now() - Date.parse(agent.finishedAt!) < AGENT_RUN_FRESH_MS) return agent;
      let canvas: Awaited<ReturnType<typeof canvasChart>> = null;
      try {
        canvas = await canvasChart(wid, operatorId, token);
      } catch {
        canvas = null; // the result service is optional; the agent run (if any) still answers
      }
      return canvas ?? agent;
    },
  };
}

import { describe, expect, it } from "vitest";
import { createChartSource } from "./chart-source";
import { createMemoryRunRepo, type RunRepo } from "../runs/repo";
import type { NewRun } from "../runs/repo";

/* ------------------------------------------------------------ chart source ------------------------------------------------------------ */

const WID = 42;
const OP = "op-hist";
const chartRows = (html: string) => [{ "html-content": html }];

async function completedAgentRun(repo: RunRepo, endedAt: Date, html: string | null) {
  const input: NewRun = {
    wid: WID,
    chatId: "11111111-1111-4111-8111-111111111111",
    messageId: null,
    threadRootId: null,
    turnId: "22222222-2222-4222-8222-222222222222",
    agent: { handle: "texera", name: "Texera" },
    requestedBy: { uid: 1, name: "Ana" },
    reason: "chart",
    cuid: 7,
    targetOperatorIds: [],
    logicalPlan: { operators: [], links: [], opsToViewResult: [], opsToReuseResult: [] },
    status: "queued",
    createdAt: endedAt,
  };
  const run = await repo.insertRun(input);
  await repo.updateRun(run.id, {
    status: "completed",
    endedAt,
    results:
      html === null
        ? {}
        : { [OP]: { resultMode: "visualization", rows: chartRows(html), totalRowCount: 1, truncated: false } },
  });
  return run;
}

function resultService(opts: { eid?: number; html?: string | null; down?: boolean } = {}) {
  const calls: string[] = [];
  const fetchImpl = (async (url: string) => {
    calls.push(url);
    if (opts.down) throw new TypeError("connect refused");
    if (url.endsWith("/latest-execution")) {
      if (opts.eid === undefined) return new Response("", { status: 404 });
      return new Response(JSON.stringify({ eid: opts.eid }), { status: 200 });
    }
    const html = opts.html ?? null;
    return new Response(JSON.stringify({ table: html === null ? [] : chartRows(html), schema: [], rowCount: 1 }), {
      status: 200,
    });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

describe("chart source", () => {
  it("a fresh agent run wins without asking the result service", async () => {
    const repo = createMemoryRunRepo();
    const now = Date.parse("2026-12-08T10:00:00.000Z");
    const run = await completedAgentRun(repo, new Date(now - 60_000), "<div>agent</div>");
    const rs = resultService({ eid: 3, html: "<div>canvas</div>" });
    const chart = await createChartSource({
      runRepo: repo,
      resultsEndpoint: "http://rs",
      fetchImpl: rs.fetchImpl,
      now: () => now,
    }).latestChart(WID, OP, "t");
    expect(chart).toEqual({
      html: "<div>agent</div>",
      from: "agent-run",
      label: `Texera agent run #${run.number}`,
      finishedAt: new Date(now - 60_000).toISOString(),
    });
    expect(rs.calls).toHaveLength(0);
  });

  it("an agent run older than 10 minutes yields to a canvas chart", async () => {
    const repo = createMemoryRunRepo();
    const now = Date.parse("2026-12-08T10:00:00.000Z");
    await completedAgentRun(repo, new Date(now - 20 * 60_000), "<div>agent</div>");
    const rs = resultService({ eid: 3, html: "<div>canvas</div>" });
    const chart = await createChartSource({
      runRepo: repo,
      resultsEndpoint: "http://rs/",
      fetchImpl: rs.fetchImpl,
      now: () => now,
    }).latestChart(WID, OP, "t");
    expect(chart).toEqual({ html: "<div>canvas</div>", from: "run", label: "Run on the canvas", finishedAt: null });
    expect(rs.calls[0]).toBe("http://rs/api/results/workflows/42/latest-execution");
    expect(rs.calls[1]).toBe(`http://rs/api/results/executions/3/operators/${OP}/pages?port=0&pageIndex=1&pageSize=1`);
  });

  it("an old agent run stays when the canvas has no chart, and a canvas chart answers when there is no agent run", async () => {
    const repo = createMemoryRunRepo();
    const now = Date.parse("2026-12-08T10:00:00.000Z");
    const old = await completedAgentRun(repo, new Date(now - 20 * 60_000), "<div>agent</div>");
    const noCanvas = resultService({ eid: 3, html: null });
    const kept = await createChartSource({ runRepo: repo, fetchImpl: noCanvas.fetchImpl, now: () => now }).latestChart(
      WID,
      OP,
      "t",
    );
    expect(kept?.label).toBe(`Texera agent run #${old.number}`);

    const empty = createMemoryRunRepo();
    const canvasOnly = resultService({ eid: 9, html: "<div>only canvas</div>" });
    const only = await createChartSource({
      runRepo: empty,
      fetchImpl: canvasOnly.fetchImpl,
      now: () => now,
    }).latestChart(WID, OP, "t");
    expect(only?.from).toBe("run");
  });

  it("nothing available gives null; an unreachable result service degrades to the agent run or null", async () => {
    const repo = createMemoryRunRepo();
    const now = Date.parse("2026-12-08T10:00:00.000Z");
    expect(
      await createChartSource({
        runRepo: repo,
        fetchImpl: resultService({ eid: undefined }).fetchImpl,
        now: () => now,
      }).latestChart(WID, OP, "t"),
    ).toBeNull();
    expect(
      await createChartSource({
        runRepo: repo,
        fetchImpl: resultService({ down: true }).fetchImpl,
        now: () => now,
      }).latestChart(WID, OP, "t"),
    ).toBeNull();
    await completedAgentRun(repo, new Date(now - 20 * 60_000), "<div>agent</div>");
    const kept = await createChartSource({
      runRepo: repo,
      fetchImpl: resultService({ down: true }).fetchImpl,
      now: () => now,
    }).latestChart(WID, OP, "t");
    expect(kept?.from).toBe("agent-run");
  });
});

describe("chart source: truncated results", () => {
  it("a stored agent result that was truncated is skipped; the canvas result answers instead", async () => {
    const repo = createMemoryRunRepo();
    const now = Date.parse("2026-12-08T10:00:00.000Z");
    const run = await completedAgentRun(repo, new Date(now - 60_000), "<div>agent</div>");
    await repo.updateRun(run.id, {
      results: {
        [OP]: { resultMode: "visualization", rows: chartRows("<div>cut</div>"), totalRowCount: 1, truncated: true },
      },
    });
    const canvas = resultService({ eid: 3, html: "<div>canvas</div>" });
    const chart = await createChartSource({ runRepo: repo, fetchImpl: canvas.fetchImpl, now: () => now }).latestChart(
      WID,
      OP,
      "t",
    );
    expect(chart).toEqual({ html: "<div>canvas</div>", from: "run", label: "Run on the canvas", finishedAt: null });
  });
});

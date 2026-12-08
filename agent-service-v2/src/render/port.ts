/** Turns visualization output into images the model can look at (implemented by src/render/chart.ts). */

export interface ChartImage {
  png: Uint8Array;
  width: number;
  height: number;
}

export interface ChartRenderer {
  /** Renders a self-contained HTML document (e.g. a Plotly chart) to a PNG; null when rendering is unavailable/fails. */
  renderHtml(html: string, size?: { width: number; height: number }): Promise<ChartImage | null>;
}

/** Where a chart's HTML comes from: the newest finished run (agent run or a person's run) that has it. */
export interface ChartSource {
  latestChart(
    wid: number,
    operatorId: string,
    token: string,
  ): Promise<{ html: string; from: "agent-run" | "run"; label: string; finishedAt: string | null } | null>;
}

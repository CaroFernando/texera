import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import pino from "pino";
import { createChartRenderer, defaultPlotlyCacheDir } from "./chart";

/**
 * Real headless Chrome. Skipped when no Chrome binary answers `--version` (CHROME_PATH, else google-chrome on PATH).
 * The probe carries the three ways a chart could move the page to a local file; a wrapped render of it must look
 * exactly like a blank render, and a visible chart must look different from blank.
 */
const chromePath = process.env.CHROME_PATH ?? "google-chrome";
// Opt-in: the default gate skips these (they launch Chrome several times). Run them with `npm run test:chrome`.
const chromeAvailable =
  process.env.TX2_CHROME_TESTS === "1" && spawnSync(chromePath, ["--version"], { timeout: 10_000 }).status === 0;
const silent = pino({ level: "silent" });

// The probe: a box drawn by its own script (proof that scripts run in the frame), plus the three ways a chart could
// move to a local file: a meta refresh, a location assignment and a file-URL iframe. The control draws the same box
// with the navigations removed (same structure: a script element and a nested frame), so a probe that leaked the
// file would differ from it.
// A pattern of 400 coloured tiles drawn by script: a flat box would compress too well to show in the PNG size.
const BOX_JS =
  'const b=document.getElementById("box");b.style.cssText="position:relative;width:900px;height:560px";' +
  'for(let i=0;i<400;i++){const d=document.createElement("div");' +
  'd.style.cssText="position:absolute;width:"+(i%40*10+5)+"px;height:"+(i%23*9+4)+"px;left:"+((i*37)%860)+"px;top:"+((i*53)%540)+"px;background:rgb("+(i*7%256)+","+(i*13%256)+","+(i*29%256)+")";' +
  "b.appendChild(d)}";
const PROBE = `<!doctype html><html><head>
<meta http-equiv="refresh" content="0;url=file:///etc/hostname">
</head><body style="margin:0">
<div id="box"></div>
<script>${BOX_JS}location="file:///etc/hostname"</script>
<iframe src="file:///etc/hostname"></iframe>
</body></html>`;
const CONTROL = `<!doctype html><html><head></head><body style="margin:0">
<div id="box"></div>
<script>${BOX_JS}</script>
<iframe></iframe>
</body></html>`;
const PLOT_DATA = Array.from({ length: 30 }, (_, i) => ((i * 37) % 23) + 2);
const PLOT = `<!doctype html><html><head><script src="https://cdn.plot.ly/plotly-2.35.2.min.js"></script></head>
<body style="margin:0"><div id="c" style="width:800px;height:500px"></div>
<script>Plotly.newPlot("c",[{type:"bar",x:${JSON.stringify(PLOT_DATA.map((_, i) => `k${i}`))},y:${JSON.stringify(PLOT_DATA)}}],{title:"Attendance",margin:{t:50,l:40,r:20,b:60}});</script>
</body></html>`;
const BLANK = `<!doctype html><html><body style="margin:0"></body></html>`;

describe.skipIf(!chromeAvailable)("chart renderer with real Chrome", () => {
  it("the probe renders to the same picture as a blank page: nothing from the local file reaches the screenshot", async () => {
    const renderer = createChartRenderer({ chromePath, timeoutMs: 60_000, log: silent });
    const control = await renderer.renderHtml(CONTROL);
    const probe = await renderer.renderHtml(PROBE);
    expect(control).not.toBeNull();
    expect(probe).not.toBeNull();
    const diff = Math.abs(probe!.png.length - control!.png.length) / control!.png.length;
    expect(diff).toBeLessThan(0.005);
  }, 180_000);

  it("a box drawn by the probe's script renders as a larger, non-blank picture than a blank page", async () => {
    const renderer = createChartRenderer({ chromePath, timeoutMs: 60_000, log: silent });
    const blank = await renderer.renderHtml(BLANK);
    const drawn = await renderer.renderHtml(CONTROL);
    expect(drawn).not.toBeNull();
    expect(drawn!.png.length).toBeGreaterThan(blank!.png.length * 1.5);
  }, 180_000);

  it("a real Plotly chart renders as a non-blank picture (skipped without the Plotly build: no cache and no CDN)", async ctx => {
    const plotlyUrl = "https://cdn.plot.ly/plotly-2.35.2.min.js";
    const cached = existsSync(join(defaultPlotlyCacheDir(), "tx2-plotly-2.35.2.js"));
    const reachable =
      cached ||
      (await fetch(plotlyUrl, { method: "HEAD" })
        .then(r => r.ok)
        .catch(() => false));
    if (!reachable) ctx.skip();
    // The renderer inlines the build from its cache, fetching it once when it is missing.
    const renderer = createChartRenderer({ chromePath, timeoutMs: 60_000, log: silent });
    const plot = await renderer.renderHtml(PLOT);
    expect(plot).not.toBeNull();
    expect(plot!.png.length).toBeGreaterThan(8 * 1024);
  }, 180_000);
});

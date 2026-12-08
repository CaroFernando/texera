import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import pino from "pino";
import { chromeArgs, createChartRenderer, CSP_META, PLOTLY_MAX_BYTES, type ChromeProcess, type SpawnFn } from "./chart";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
const silent = pino({ level: "silent" });
const PLOTLY_URL = "https://cdn.plot.ly/plotly-2.35.2.min.js";
const PLOT_HTML = `<html><head><script src="${PLOTLY_URL}"></script></head><body><div>chart</div></body></html>`;

/** The chart document the wrapper carries in its srcdoc (unescaped). */
function srcdocOf(wrapper: string | undefined): string {
  const match = /srcdoc="([^"]*)"/.exec(wrapper ?? "");
  if (!match) throw new Error("no srcdoc in the written page");
  return match[1]
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

const tempDirs: string[] = [];
afterEach(async () => {
  while (tempDirs.length) await rm(tempDirs.pop()!, { recursive: true, force: true });
});
async function tempDir() {
  const dir = await mkdtemp(join(tmpdir(), "chart-spec-"));
  tempDirs.push(dir);
  return dir;
}

interface Call {
  file: string;
  args: string[];
  options: { detached: boolean; stdio: "ignore"; windowsHide: boolean };
  /** The HTML document as Chrome found it on disk. */
  written?: string;
}

/**
 * A fake Chrome. "ok" writes the screenshot and exits 0; "fail" exits 1; "empty" exits 0 with no screenshot; "hang"
 * never exits. Every call records its arguments and the document it was given.
 */
function fakeChrome(opts: { mode?: "ok" | "fail" | "empty" | "hang"; delayMs?: number } = {}) {
  const calls: Call[] = [];
  let running = 0;
  let maxRunning = 0;
  const spawnImpl: SpawnFn = (file, args, options) => {
    const call: Call = { file, args, options };
    calls.push(call);
    running++;
    maxRunning = Math.max(maxRunning, running);
    const child = new EventEmitter() as EventEmitter & { pid: number };
    child.pid = 4242;
    if (opts.mode === "hang") return child as unknown as ChromeProcess;
    setTimeout(async () => {
      running--;
      call.written = await readFile(fileURLToPath(args.at(-1)!), "utf8");
      const shot = args.find(a => a.startsWith("--screenshot="))!.slice("--screenshot=".length);
      if (opts.mode === "fail") child.emit("exit", 1);
      else {
        await writeFile(shot, opts.mode === "empty" ? new Uint8Array() : PNG);
        child.emit("exit", 0);
      }
    }, opts.delayMs ?? 0);
    return child as unknown as ChromeProcess;
  };
  return { spawnImpl, calls, maxRunning: () => maxRunning };
}

/** A fetch for the Plotly CDN: returns `code` for the Plotly URL and records every URL asked for. */
function plotlyFetch(code = "/*plotly-code*/", headers: Record<string, string> = {}) {
  const urls: string[] = [];
  const fetchImpl = (async (url: string) => {
    urls.push(url);
    return new Response(code, { status: 200, headers });
  }) as unknown as typeof fetch;
  return { fetchImpl, urls };
}

describe("chart renderer: process", () => {
  it("runs Chrome detached, without a shell, with the hardened flags and no --no-sandbox", async () => {
    const chrome = fakeChrome();
    const renderer = createChartRenderer({ chromePath: "/usr/bin/chrome", spawnImpl: chrome.spawnImpl, log: silent });
    const image = await renderer.renderHtml("<html>chart</html>");
    expect(image).toEqual({ png: PNG, width: 900, height: 560 });
    const call = chrome.calls[0];
    expect(call.file).toBe("/usr/bin/chrome");
    expect(call.options.detached).toBe(true);
    expect(call.args).toEqual(
      expect.arrayContaining([
        "--headless=new",
        "--window-size=900,560",
        "--virtual-time-budget=8000",
        "--host-resolver-rules=MAP * ~NOTFOUND",
        "--disable-extensions",
        "--disable-background-networking",
        "--disable-sync",
        "--no-default-browser-check",
        expect.stringMatching(/^--user-data-dir=.+/),
      ]),
    );
    expect(call.args).not.toContain("--no-sandbox");
    expect(call.args.at(-1)).toMatch(/^file:\/\/.+chart\.html$/);
  });

  it("the flag list is exactly what the renderer documents", () => {
    const args = chromeArgs({
      profileDir: "/tmp/p",
      width: 10,
      height: 20,
      screenshot: "/tmp/s.png",
      url: "file:///x",
    });
    expect(args).toContain("--user-data-dir=/tmp/p");
    expect(args).toContain("--screenshot=/tmp/s.png");
    expect(args).toContain("--window-size=10,20");
    expect(args.some(a => a.includes("no-sandbox"))).toBe(false);
  });

  it("removes its temp directory after rendering", async () => {
    const chrome = fakeChrome();
    await createChartRenderer({ spawnImpl: chrome.spawnImpl, log: silent }).renderHtml("<html/>");
    const shot = chrome.calls[0].args.find(a => a.startsWith("--screenshot="))!.slice("--screenshot=".length);
    expect(existsSync(shot)).toBe(false);
  });

  it("returns null when Chrome fails or writes nothing", async () => {
    expect(
      await createChartRenderer({ spawnImpl: fakeChrome({ mode: "fail" }).spawnImpl, log: silent }).renderHtml(
        "<html/>",
      ),
    ).toBeNull();
    expect(
      await createChartRenderer({ spawnImpl: fakeChrome({ mode: "empty" }).spawnImpl, log: silent }).renderHtml(
        "<html/>",
      ),
    ).toBeNull();
  });

  it("kills the whole process group when Chrome does not finish in time", async () => {
    const chrome = fakeChrome({ mode: "hang" });
    const killed: [number, string][] = [];
    const renderer = createChartRenderer({
      spawnImpl: chrome.spawnImpl,
      timeoutMs: 30,
      killGroup: (pid, signal) => killed.push([pid, signal]),
      log: silent,
    });
    expect(await renderer.renderHtml("<html/>")).toBeNull();
    expect(killed).toEqual([[4242, "SIGKILL"]]);
  });

  it("renders one at a time", async () => {
    const chrome = fakeChrome({ delayMs: 15 });
    const renderer = createChartRenderer({ spawnImpl: chrome.spawnImpl, log: silent });
    await Promise.all([renderer.renderHtml("a"), renderer.renderHtml("b"), renderer.renderHtml("c")]);
    expect(chrome.calls).toHaveLength(3);
    expect(chrome.maxRunning()).toBe(1);
  });

  it("uses CHROME_PATH from the environment when no path is given", async () => {
    const previous = process.env.CHROME_PATH;
    process.env.CHROME_PATH = "/opt/chrome/chrome";
    try {
      const chrome = fakeChrome();
      await createChartRenderer({ spawnImpl: chrome.spawnImpl, log: silent }).renderHtml("<html/>");
      expect(chrome.calls[0].file).toBe("/opt/chrome/chrome");
    } finally {
      if (previous === undefined) delete process.env.CHROME_PATH;
      else process.env.CHROME_PATH = previous;
    }
  });
});

describe("chart renderer: the document", () => {
  it("is written with the CSP meta as its first element", async () => {
    const chrome = fakeChrome();
    await createChartRenderer({ spawnImpl: chrome.spawnImpl, log: silent }).renderHtml("<html>chart</html>");
    const written = srcdocOf(chrome.calls[0].written);
    expect(written.startsWith(CSP_META)).toBe(true);
    expect(CSP_META).toContain("default-src 'none'");
    expect(CSP_META).toContain("connect-src 'none'");
    expect(CSP_META).toContain("frame-src 'none'");
  });

  it("inlines the Plotly build for a CDN tag, fetching it once per version and caching it on disk", async () => {
    const chrome = fakeChrome();
    const cacheDir = await tempDir();
    const plotly = plotlyFetch();
    const renderer = createChartRenderer({
      spawnImpl: chrome.spawnImpl,
      fetchImpl: plotly.fetchImpl,
      cacheDir,
      log: silent,
    });
    await renderer.renderHtml(PLOT_HTML);
    await renderer.renderHtml(PLOT_HTML);
    expect(plotly.urls).toEqual([PLOTLY_URL]);
    expect(srcdocOf(chrome.calls[0].written)).toContain("/*plotly-code*/");
    expect(srcdocOf(chrome.calls[0].written)).not.toContain(PLOTLY_URL);
    expect(existsSync(join(cacheDir, "tx2-plotly-2.35.2.js"))).toBe(true);
  });

  it("the disk cache serves a later renderer without fetching again", async () => {
    const cacheDir = await tempDir();
    const first = plotlyFetch();
    await createChartRenderer({
      spawnImpl: fakeChrome().spawnImpl,
      fetchImpl: first.fetchImpl,
      cacheDir,
      log: silent,
    }).renderHtml(PLOT_HTML);
    const second = plotlyFetch();
    const chrome = fakeChrome();
    await createChartRenderer({
      spawnImpl: chrome.spawnImpl,
      fetchImpl: second.fetchImpl,
      cacheDir,
      log: silent,
    }).renderHtml(PLOT_HTML);
    expect(second.urls).toEqual([]);
    expect(srcdocOf(chrome.calls[0].written)).toContain("/*plotly-code*/");
  });

  it("fetches only the Plotly CDN: other external scripts stay as they are", async () => {
    const chrome = fakeChrome();
    const plotly = plotlyFetch();
    const html = '<script src="https://evil.example/x.js"></script><div>chart</div>';
    await createChartRenderer({
      spawnImpl: chrome.spawnImpl,
      fetchImpl: plotly.fetchImpl,
      cacheDir: await tempDir(),
      log: silent,
    }).renderHtml(html);
    expect(plotly.urls).toEqual([]);
    expect(srcdocOf(chrome.calls[0].written)).toContain('<script src="https://evil.example/x.js"></script>');
  });

  it("a Plotly build over the size cap is not inlined", async () => {
    const chrome = fakeChrome();
    const plotly = plotlyFetch("x", { "content-length": String(PLOTLY_MAX_BYTES + 1) });
    await createChartRenderer({
      spawnImpl: chrome.spawnImpl,
      fetchImpl: plotly.fetchImpl,
      cacheDir: await tempDir(),
      log: silent,
    }).renderHtml(PLOT_HTML);
    expect(srcdocOf(chrome.calls[0].written)).toContain(PLOTLY_URL);
  });

  it("documents with file and loopback references are written unchanged, for the CSP and the flags to block", async () => {
    const chrome = fakeChrome();
    const html = '<iframe src="file:///etc/hosts"></iframe><img src="http://127.0.0.1:9/x.png"><div>chart</div>';
    await createChartRenderer({ spawnImpl: chrome.spawnImpl, log: silent }).renderHtml(html);
    expect(srcdocOf(chrome.calls[0].written)).toBe(CSP_META + html);
    expect(chrome.calls[0].args).toContain("--host-resolver-rules=MAP * ~NOTFOUND");
  });
});

describe("chart renderer: queue cap", () => {
  it("renders beyond the waiting cap are refused with null at once", async () => {
    const chrome = fakeChrome({ delayMs: 15 });
    const renderer = createChartRenderer({ spawnImpl: chrome.spawnImpl, log: silent });
    const results = await Promise.all([1, 2, 3, 4, 5].map(i => renderer.renderHtml(`<p>${i}</p>`)));
    expect(results.filter(r => r === null)).toHaveLength(2);
    expect(results.filter(r => r !== null)).toHaveLength(3);
    expect(chrome.calls).toHaveLength(3);
  });
});

describe("chart renderer: the page Chrome screenshots", () => {
  it("wraps the chart in a sandboxed srcdoc iframe with no same-origin and no top navigation", async () => {
    const chrome = fakeChrome();
    await createChartRenderer({ spawnImpl: chrome.spawnImpl, log: silent }).renderHtml("<html>chart</html>");
    const wrapper = chrome.calls[0].written!;
    expect(wrapper).toContain('sandbox="allow-scripts"');
    expect(wrapper).not.toContain("allow-same-origin");
    expect(wrapper).not.toContain("allow-top-navigation");
    expect(wrapper).toContain("default-src &#39;none&#39;");
  });

  it("the Plotly cache directory is private (0700) and the build is written atomically", async () => {
    const { statSync } = await import("node:fs");
    const base = await tempDir();
    const cacheDir = join(base, "nested", "plotly");
    const plotly = plotlyFetch();
    await createChartRenderer({
      spawnImpl: fakeChrome().spawnImpl,
      fetchImpl: plotly.fetchImpl,
      cacheDir,
      log: silent,
    }).renderHtml(PLOT_HTML);
    expect(statSync(cacheDir).mode & 0o777).toBe(0o700);
    const cached = join(cacheDir, "tx2-plotly-2.35.2.js");
    expect(statSync(cached).size).toBeGreaterThan(0);
    const leftovers = (await import("node:fs/promises")).readdir;
    expect((await leftovers(cacheDir)).filter(f => f.endsWith(".tmp"))).toEqual([]);
  });
});

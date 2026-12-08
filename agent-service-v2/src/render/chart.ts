import { spawn as nodeSpawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { logger as defaultLogger } from "../logger";
import type { ChartImage, ChartRenderer } from "./port";

export const CHART_WIDTH = 900;
export const CHART_HEIGHT = 560;
const DEFAULT_TIMEOUT_MS = 20_000;
/** Renders that may wait behind the one running; more than this are refused. */
export const MAX_WAITING = 3;
/** Largest Plotly build the service will inline (the real one is about 4.7 MB). */
export const PLOTLY_MAX_BYTES = 10 * 1024 * 1024;
const PLOTLY_ORIGIN = "https://cdn.plot.ly/";

/**
 * Content-Security-Policy of every rendered document. Scripts may run inline (the chart's own code and the inlined
 * Plotly build) but nothing is loaded from the network, and frames, forms and fetches are blocked.
 */
export const CONTENT_SECURITY_POLICY =
  "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; frame-src 'none'; connect-src 'none'";
export const CSP_META = `<meta http-equiv="Content-Security-Policy" content="${CONTENT_SECURITY_POLICY}">`;

/** A Plotly script tag that points at the CDN; group 1 is the version. */
const PLOTLY_TAG =
  /<script\b[^>]*?\bsrc=["']https:\/\/cdn\.plot\.ly\/plotly-([0-9]+(?:\.[0-9]+)*)(?:\.min)?\.js["'][^>]*>\s*<\/script\s*>/gi;

/** The spawned process, as far as the renderer uses it. */
export interface ChromeProcess {
  pid?: number;
  on(event: "exit", listener: (code: number | null) => void): unknown;
  on(event: "error", listener: (err: Error) => void): unknown;
}
export type SpawnFn = (
  file: string,
  args: string[],
  options: { detached: boolean; stdio: "ignore"; windowsHide: boolean },
) => ChromeProcess;

export interface ChartRendererOptions {
  /** Headless Chrome binary. Default: CHROME_PATH from the environment, else "google-chrome". */
  chromePath?: string;
  timeoutMs?: number;
  spawnImpl?: SpawnFn;
  /** Kills a process group (the renderer's Chrome and its helpers). Default: process.kill(-pid, signal). */
  killGroup?: (pid: number, signal: NodeJS.Signals) => void;
  /** Fetch for the Plotly build (default: the global fetch). */
  fetchImpl?: typeof fetch;
  /** Where the Plotly build is cached on disk. Default: the OS temp directory. */
  cacheDir?: string;
  log?: Pick<typeof defaultLogger, "warn" | "error">;
}

/** Escapes the one sequence that would end an inline script early. */
const escapeForScript = (code: string) => code.replace(/<\/script/gi, "<\\/script");

/**
 * Replaces Plotly CDN script tags with the library itself. Only https://cdn.plot.ly/ is fetched, only for a version the
 * tag names, once per version (memory, then the disk cache). Other external scripts are left alone and fail under the CSP.
 */
/**
 * Private cache for the Plotly build: DATA_DIR/cache/plotly, else ~/.cache/texera-v2/plotly. Created with mode 0700.
 */
export function defaultPlotlyCacheDir(): string {
  const root = process.env.DATA_DIR ?? join(homedir(), ".cache", "texera-v2");
  return join(root, "cache", "plotly");
}

/** Writes through a temp file and a rename, so a reader never sees a half-written build. */
async function writeCacheFile(file: string, code: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  await writeFile(temp, code, { encoding: "utf8", mode: 0o600 });
  await rename(temp, file);
}

export function createPlotlyInliner(opts: {
  fetchImpl?: typeof fetch;
  cacheDir?: string;
  log?: Pick<typeof defaultLogger, "warn">;
}) {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const cacheDir = opts.cacheDir ?? defaultPlotlyCacheDir();
  const log = opts.log ?? defaultLogger;
  const memory = new Map<string, string>();

  async function load(version: string): Promise<string | null> {
    const cached = memory.get(version);
    if (cached !== undefined) return cached;
    const file = join(cacheDir, `tx2-plotly-${version}.js`);
    try {
      const info = await stat(file);
      if (info.isFile() && info.size > 0 && info.size <= PLOTLY_MAX_BYTES) {
        const onDisk = await readFile(file, "utf8");
        memory.set(version, onDisk);
        return onDisk;
      }
    } catch {
      // not cached yet
    }
    try {
      const res = await fetchImpl(`${PLOTLY_ORIGIN}plotly-${version}.min.js`);
      if (!res.ok) return null;
      const declared = Number(res.headers.get("content-length") ?? "0");
      if (declared > PLOTLY_MAX_BYTES) return null;
      const code = await res.text();
      if (code.length === 0 || code.length > PLOTLY_MAX_BYTES) return null;
      memory.set(version, code);
      await writeCacheFile(file, code).catch(err => log.warn({ err, version }, "could not cache the Plotly build"));
      return code;
    } catch (err) {
      log.warn({ err, version }, "could not fetch the Plotly build; the chart keeps its CDN tag");
      return null;
    }
  }

  return {
    async inline(html: string): Promise<string> {
      const versions = [...new Set([...html.matchAll(PLOTLY_TAG)].map(m => m[1]))];
      if (versions.length === 0) return html;
      const codes = new Map<string, string>();
      for (const version of versions) {
        const code = await load(version);
        if (code !== null) codes.set(version, code);
      }
      return html.replace(PLOTLY_TAG, (tag, version: string) => {
        const code = codes.get(version);
        return code === undefined ? tag : `<script>${escapeForScript(code)}</script>`;
      });
    },
  };
}

// Deployment requirement: Chrome should run as an unprivileged OS user with no access to the service's secrets, the
// database or the workflow data directories. Running it as another OS user needs root, which this prototype does not
// have, so it is not done here; the flags below are the in-process part of the sandbox.
/** Escapes text for a double-quoted HTML attribute. */
export function escapeAttr(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/'/g, "&#39;");
}

/**
 * The page Chrome screenshots: the chart document inside a sandboxed iframe (scripts only; no same-origin, no top
 * navigation). The chart cannot move the top page to a file: URL, so the screenshot only ever shows the chart.
 */
export function wrapperHtml(chartDocument: string, size: { width: number; height: number }): string {
  return (
    '<!doctype html><html><head><meta charset="utf-8">' +
    // A srcdoc frame inherits this policy as well as its own, so the wrapper must allow what the chart needs (inline
    // scripts and styles, data images and fonts). The wrapper itself has no script; the sandbox and frame-src keep the
    // chart from navigating anywhere.
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; frame-src about: data:; connect-src 'none'\">" +
    "<style>html,body{margin:0;background:#fff}</style></head><body>" +
    `<iframe sandbox="allow-scripts" srcdoc="${escapeAttr(chartDocument)}" ` +
    `style="border:0;width:${size.width}px;height:${size.height}px"></iframe>` +
    "</body></html>"
  );
}

/** Chrome flags: no network (the host resolver maps every name to NOTFOUND), no extensions, a throwaway profile. */
export function chromeArgs(opts: {
  profileDir: string;
  width: number;
  height: number;
  screenshot: string;
  url: string;
}) {
  return [
    "--headless=new",
    "--disable-gpu",
    "--hide-scrollbars",
    "--no-first-run",
    `--window-size=${opts.width},${opts.height}`,
    "--virtual-time-budget=8000",
    "--host-resolver-rules=MAP * ~NOTFOUND",
    "--disable-extensions",
    "--disable-background-networking",
    "--disable-sync",
    "--no-default-browser-check",
    `--user-data-dir=${opts.profileDir}`,
    `--screenshot=${opts.screenshot}`,
    opts.url,
  ];
}

/**
 * Renders HTML to a PNG with headless Chrome. One render at a time (a queue). The document is written with a CSP first;
 * Plotly is inlined; Chrome runs in its own process group, which is killed on timeout; the temp directory is always
 * removed. Any failure yields null.
 */
export function createChartRenderer(opts: ChartRendererOptions = {}): ChartRenderer {
  const chromePath = opts.chromePath ?? process.env.CHROME_PATH ?? "google-chrome";
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const spawnImpl: SpawnFn = opts.spawnImpl ?? (nodeSpawn as unknown as SpawnFn);
  const killGroup =
    opts.killGroup ??
    ((pid: number, signal: NodeJS.Signals) => {
      try {
        process.kill(-pid, signal);
      } catch {
        // the group is already gone
      }
    });
  const log = opts.log ?? defaultLogger;
  const inliner = createPlotlyInliner({ fetchImpl: opts.fetchImpl, cacheDir: opts.cacheDir, log });
  let queue: Promise<unknown> = Promise.resolve();
  let waiting = 0;

  function runChrome(args: string[]): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = spawnImpl(chromePath, args, { detached: true, stdio: "ignore", windowsHide: true });
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        if (child.pid !== undefined) killGroup(child.pid, "SIGKILL");
        reject(new Error(`Chrome did not finish within ${timeoutMs} ms`));
      }, timeoutMs);
      child.on("error", err => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      });
      child.on("exit", code => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(new Error(`Chrome exited with code ${code}`));
      });
    });
  }

  async function render(html: string, size: { width: number; height: number }): Promise<ChartImage | null> {
    let dir: string | undefined;
    try {
      dir = await mkdtemp(join(tmpdir(), "texera-chart-"));
      const htmlPath = join(dir, "chart.html");
      const pngPath = join(dir, "chart.png");
      const chartDocument = CSP_META + (await inliner.inline(html));
      await writeFile(htmlPath, wrapperHtml(chartDocument, size), "utf8");
      await runChrome(
        chromeArgs({
          profileDir: join(dir, "profile"),
          width: size.width,
          height: size.height,
          screenshot: pngPath,
          url: pathToFileURL(htmlPath).href,
        }),
      );
      const png = new Uint8Array(await readFile(pngPath));
      if (png.length === 0) throw new Error("Chrome wrote no screenshot");
      return { png, width: size.width, height: size.height };
    } catch (err) {
      log.warn({ err }, "chart rendering failed");
      return null;
    } finally {
      if (dir) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  return {
    renderHtml(html, size = { width: CHART_WIDTH, height: CHART_HEIGHT }) {
      // More than MAX_WAITING renders already queued: refuse now, the caller falls back to text.
      if (waiting >= MAX_WAITING) {
        log.warn({ waiting }, "chart render queue is full");
        return Promise.resolve(null);
      }
      waiting++;
      const next = queue.then(() => {
        waiting--;
        return render(html, size);
      });
      queue = next.catch(() => undefined);
      return next;
    },
  };
}

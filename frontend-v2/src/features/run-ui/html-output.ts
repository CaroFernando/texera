/**
 * The HTML of a visualization snapshot: the "html-content" field of the first row, or else the first string
 * value starting with "<" in that row. Null when there is none.
 */
export function visualizationHtml(rows: Record<string, unknown>[]): string | null {
  const first = rows[0];
  if (!first) return null;
  const named = first["html-content"];
  if (typeof named === "string") return named;
  for (const value of Object.values(first)) {
    if (typeof value === "string" && value.startsWith("<")) return value;
  }
  return null;
}

/** Restricts what visualization HTML may load: no network requests except the plot CDNs and static assets. */
export const VISUALIZATION_CSP =
  "default-src 'none'; script-src 'unsafe-inline' https://cdn.plot.ly https://cdn.jsdelivr.net; style-src 'unsafe-inline' https:; img-src data: blob: https:; font-src data: https:; connect-src 'none'";

const CSP_META = `<meta http-equiv="Content-Security-Policy" content="${VISUALIZATION_CSP}">`;

/** Prepends the visualization CSP: right after <head> when present, otherwise at the start. */
export function withCsp(html: string): string {
  const head = /<head(\s[^>]*)?>/i.exec(html);
  if (head) {
    const at = head.index + head[0].length;
    return html.slice(0, at) + CSP_META + html.slice(at);
  }
  return CSP_META + html;
}

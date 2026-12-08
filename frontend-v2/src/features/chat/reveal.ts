import type { Part } from "@texera-v2/protocol";

/** Visible units of a part list: each text character and each non-text part (a chip) counts as one. */
export function revealUnits(parts: Part[]): number {
  let units = 0;
  for (const p of parts) units += p.type === "text" ? p.text.length : 1;
  return units;
}

/**
 * The leading `count` units of `parts`. A partly shown text part is cut (never inside a surrogate pair); a non-text
 * part appears whole once the count reaches it.
 */
export function revealParts(parts: Part[], count: number): Part[] {
  const out: Part[] = [];
  let left = count;
  for (const p of parts) {
    if (left <= 0) break;
    if (p.type !== "text") {
      out.push(p);
      left -= 1;
      continue;
    }
    if (p.text.length <= left) {
      out.push(p);
      left -= p.text.length;
      continue;
    }
    let cut = left;
    const code = p.text.charCodeAt(cut - 1);
    if (code >= 0xd800 && code <= 0xdbff) cut -= 1;
    if (cut > 0) out.push({ type: "text", text: p.text.slice(0, cut) });
    left = 0;
  }
  return out;
}

/** The next revealed count: closes about a sixth of the gap per frame, and at least one unit. */
export function nextRevealCount(shown: number, total: number): number {
  if (shown >= total) return total;
  return Math.min(total, shown + Math.max(1, Math.ceil((total - shown) / 6)));
}

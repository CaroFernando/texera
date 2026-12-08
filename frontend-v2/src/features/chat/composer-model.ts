import type { Part } from "@texera-v2/protocol";

/** A mention or operator reference the user picked from the popup; `display` is what sits in the text. */
export interface ComposerToken {
  display: string;
  part: Part;
}

export interface Trigger {
  kind: "@" | "#";
  /** Text typed after the trigger character, up to the caret. */
  query: string;
  /** Index of the trigger character in the text. */
  start: number;
}

const TRIGGER_RE = /(^|\s)([@#])([^\s@#]*)$/;

/** The "@" or "#" trigger the caret is in, if any. "a@b" is not a trigger. */
export function activeTrigger(text: string, caret: number): Trigger | null {
  const m = TRIGGER_RE.exec(text.slice(0, caret));
  if (!m) return null;
  return {
    kind: m[2] as "@" | "#",
    query: m[3] ?? "",
    start: m.index + (m[1] ?? "").length,
  };
}

const BOUNDARY_RE = /^[\s\p{P}]$/u;

/** A token must not run into a longer word: "@Ana" does not match inside "@Anabel". */
function endsAtBoundary(text: string, end: number): boolean {
  return end >= text.length || BOUNDARY_RE.test(text.charAt(end));
}

/**
 * Converts the composer text into message parts. Only tokens whose display text is still in the text
 * become parts; everything else (including text the user typed by hand) stays plain text.
 */
export function buildParts(text: string, tokens: ComposerToken[]): Part[] {
  const seen = new Set<string>();
  const present = tokens.filter(t => {
    if (t.display.length === 0 || seen.has(t.display) || !text.includes(t.display)) return false;
    seen.add(t.display);
    return true;
  });

  const out: Part[] = [];
  let buf = "";
  let i = 0;
  while (i < text.length) {
    let hit: ComposerToken | undefined;
    for (const t of present) {
      if (
        text.startsWith(t.display, i) &&
        endsAtBoundary(text, i + t.display.length) &&
        (hit === undefined || t.display.length > hit.display.length)
      ) {
        hit = t;
      }
    }
    if (hit) {
      if (buf) out.push({ type: "text", text: buf });
      buf = "";
      out.push(hit.part);
      i += hit.display.length;
    } else {
      buf += text.charAt(i);
      i += 1;
    }
  }
  if (buf) out.push({ type: "text", text: buf });

  // Trim the outer whitespace of the message, then drop empty text parts.
  const first = out[0];
  if (first?.type === "text") out[0] = { type: "text", text: first.text.trimStart() };
  const last = out[out.length - 1];
  if (last?.type === "text") out[out.length - 1] = { type: "text", text: last.text.trimEnd() };
  return out.filter(p => p.type !== "text" || p.text.length > 0);
}

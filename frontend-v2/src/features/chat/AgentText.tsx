import { Fragment, useEffect, useState, type ReactNode } from "react";
import type { Part } from "@texera-v2/protocol";
import { usePrefersReducedMotion } from "./reduced-motion";
import { nextRevealCount, revealParts, revealUnits } from "./reveal";
import { Parts, type OperatorHandlers } from "./Parts";
import { parseBlocks, safeHref, type Block } from "./markdown-model";

/*
 * Lightweight markdown for agent text. Builds React elements only (no innerHTML). Supported: paragraphs,
 * headings, **bold**, *italic*, `code`, fenced code blocks, bullet and numbered lists, and links
 * (http, https and mailto only; anything else renders as plain text).
 *
 * Non-text parts (mentions, operator references) are swapped for private-use placeholder characters before
 * parsing, so they survive block and inline parsing and render as chips inline.
 */

const OPEN = "";
const CLOSE = "";
/** Inline grammar: `code`, **bold**, *italic*, [label](url), and placeholders for non-text parts. */
const INLINE_RE = new RegExp(
  [
    "`([^`\\n]+)`",
    "\\*\\*([^*\\n]+?)\\*\\*",
    "\\*([^*\\n]+?)\\*",
    "\\[([^\\]\\n]+)\\]\\(([^)\\s]+)\\)",
    `${OPEN}(\\d+)${CLOSE}`,
  ].join("|"),
  "g",
);

function renderInline(text: string, inline: Part[], handlers: OperatorHandlers, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let last = 0;
  let n = 0;
  for (const m of text.matchAll(INLINE_RE)) {
    const start = m.index ?? 0;
    if (start > last) nodes.push(text.slice(last, start));
    const key = `${keyPrefix}-${n++}`;
    const [, code, bold, italic, linkLabel, linkUrl, placeholder] = m;
    if (code !== undefined) {
      nodes.push(
        <code key={key} className="rounded bg-ink/[0.06] px-1 font-mono text-[12.5px]">
          {code}
        </code>,
      );
    } else if (bold !== undefined) {
      nodes.push(<strong key={key}>{renderInline(bold, inline, handlers, key)}</strong>);
    } else if (italic !== undefined) {
      nodes.push(<em key={key}>{renderInline(italic, inline, handlers, key)}</em>);
    } else if (linkLabel !== undefined) {
      const href = safeHref(linkUrl ?? "");
      nodes.push(
        href ? (
          <a
            key={key}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-agent underline underline-offset-2"
          >
            {linkLabel}
          </a>
        ) : (
          <Fragment key={key}>{linkLabel}</Fragment>
        ),
      );
    } else if (placeholder !== undefined) {
      const part = inline[Number(placeholder)];
      if (part) nodes.push(<Parts key={key} parts={[part]} {...handlers} />);
    }
    last = start + m[0].length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

function renderBlock(block: Block, index: number, inline: Part[], handlers: OperatorHandlers): ReactNode {
  const key = `b${index}`;
  switch (block.kind) {
    case "code":
      return (
        <pre key={key} className="my-1.5 overflow-x-auto rounded-md bg-ink/[0.05] p-2.5 font-mono text-[12.5px]">
          <code>{block.code}</code>
        </pre>
      );
    case "heading":
      return (
        <p key={key} className="font-semibold">
          {renderInline(block.text, inline, handlers, key)}
        </p>
      );
    case "ul":
      return (
        <ul key={key} className="my-1 list-disc space-y-0.5 pl-5">
          {block.items.map((item, j) => (
            <li key={j}>{renderInline(item, inline, handlers, `${key}-${j}`)}</li>
          ))}
        </ul>
      );
    case "ol":
      return (
        <ol key={key} className="my-1 list-decimal space-y-0.5 pl-5">
          {block.items.map((item, j) => (
            <li key={j}>{renderInline(item, inline, handlers, `${key}-${j}`)}</li>
          ))}
        </ol>
      );
    case "paragraph":
      return (
        <p key={key} className="my-1 break-words">
          {block.lines.map((line, j) => (
            <Fragment key={j}>
              {j > 0 && <br />}
              {renderInline(line, inline, handlers, `${key}-${j}`)}
            </Fragment>
          ))}
        </p>
      );
  }
}

export interface AgentTextProps extends OperatorHandlers {
  parts: Part[];
  /** Blinking caret at the end while the agent is still writing. */
  caret?: boolean;
  /**
   * Reveal the text progressively while the reply streams. Finished text (reveal off) renders in full at once,
   * and so does everything under reduced motion.
   */
  reveal?: boolean;
}

export function AgentText({ parts, caret = false, reveal = false, ...handlers }: AgentTextProps) {
  const reduced = usePrefersReducedMotion();
  const animate = reveal && !reduced;
  const total = revealUnits(parts);
  // Text already there at mount shows at once; only text that streams in afterwards is revealed.
  const [shown, setShown] = useState(total);

  // Catch up toward the target text one frame at a time; the target grows as deltas arrive.
  useEffect(() => {
    if (!animate || shown >= total) return;
    const frame = requestAnimationFrame(() => setShown(s => nextRevealCount(s, total)));
    return () => cancelAnimationFrame(frame);
  }, [animate, shown, total]);

  const visible = animate ? revealParts(parts, shown) : parts;
  let text = "";
  const inline: Part[] = [];
  for (const p of visible) {
    if (p.type === "text") text += p.text;
    else {
      text += `${OPEN}${inline.length}${CLOSE}`;
      inline.push(p);
    }
  }
  const blocks = parseBlocks(text);
  return (
    <div className="agent-text break-words">
      {blocks.map((b, i) => renderBlock(b, i, inline, handlers))}
      {caret && (
        <span aria-hidden="true" className="ml-0.5 inline-block h-3.5 w-[2px] translate-y-[2px] animate-pulse bg-ink" />
      )}
    </div>
  );
}

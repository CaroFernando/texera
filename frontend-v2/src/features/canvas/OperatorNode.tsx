import { useState, type CSSProperties } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { AlertCircle, AlertTriangle, Box, Info, Lock, MessageSquareText, Play } from "lucide-react";
import type { Annotation } from "@texera-v2/protocol";
import { cn } from "@/components/ui/cn";
import type { OperatorFlowNode } from "./flow-mapping";
import type { PreviewKind, SuggestionItem } from "./preview-mapping";
import type { MotionKind } from "./suggestion-motion";
import type { OperatorCategory } from "./operator-category";
import type { RunBadge, RunTone } from "./run-stats";

/** Operator icon from /operator_images; falls back to a generic glyph when the PNG is missing. */
function OperatorIcon({ operatorType, size }: { operatorType: string; size: number }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <Box width={size} height={size} aria-hidden="true" className="text-ink-2" />;
  return (
    <img
      src={`/operator_images/${operatorType}.png`}
      alt=""
      width={size}
      height={size}
      draggable={false}
      onError={() => setFailed(true)}
      className="shrink-0 object-contain select-none dark:[filter:invert(1)_hue-rotate(180deg)]"
    />
  );
}

/** Category colour as a CSS variable, read by the tile tint (`.tx-op-tile`) and the top stripe. */
function categoryStyle(category: OperatorCategory | undefined): CSSProperties | undefined {
  return category ? ({ "--op-cat": `var(--tx-cat-${category})` } as CSSProperties) : undefined;
}

/** Ports are spread evenly down the side of the square. */
function portTop(index: number, count: number): CSSProperties {
  return { top: `${((index + 1) / (count + 1)) * 100}%` };
}

const PREVIEW_TITLE: Record<PreviewKind, string> = {
  added: "Suggested operator",
  modified: "Suggested change",
  removed: "Suggested removal",
};
/** Max characters of a property value in the inline diff; the full value is in the title. */
const INLINE_VALUE_LENGTH = 24;
const INLINE_ROWS = 3;

function truncateValue(text: string, max = INLINE_VALUE_LENGTH): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** "+N more suggestion(s)" chip for an item several suggestions touch. */
function MoreChip({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span className="rounded bg-surface px-1 text-[10px] font-medium whitespace-nowrap text-ink-2 ring-1 ring-line">
      +{count} more suggestion{count === 1 ? "" : "s"}
    </span>
  );
}

/**
 * The agent's reasoning for a suggested item, always visible under the node (no hover or click needed).
 * Long reasons are clamped to three lines; the full text is in the title.
 */
export function ReasonNote({ rationales, className }: { rationales: string[]; className?: string }) {
  if (rationales.length === 0) return null;
  const text = rationales.join(" · ");
  return (
    <div
      data-testid="suggestion-reason"
      title={text}
      className={cn("w-[200px] text-left text-[10.5px] leading-snug whitespace-normal text-ink-2", className)}
    >
      {/* Clamp on the inner element so padding on the box never shows a cut-off fourth line. */}
      <p className="line-clamp-3">
        <span className="font-semibold text-ai">Why: </span>
        {text}
      </p>
    </div>
  );
}

/** Hover card for a suggestion item: the full property diff (old → new). The reasoning is always shown inline. */
function PreviewTooltip({ preview }: { preview: SuggestionItem }) {
  if (preview.changes.length === 0) return null;
  return (
    <div
      role="tooltip"
      className="pointer-events-none absolute top-0 left-[72px] z-20 hidden w-[240px] flex-col gap-1.5 rounded-lg border border-line bg-raised p-2.5 text-[11px] text-ink shadow-lg group-hover:flex"
    >
      <div className="font-semibold">
        {PREVIEW_TITLE[preview.kind]} · {preview.tag}
      </div>
      {preview.changes.length > 0 ? (
        <ul className="flex flex-col gap-0.5 font-mono text-[10.5px]">
          {preview.changes.map(c => (
            <li key={c.label} className="break-all">
              <span className="text-ink-2">{c.label}: </span>
              <span className="text-ink-3 line-through">{c.before}</span> → <span className="text-ink">{c.after}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * Inline diff under a modified operator, always visible: up to three `label: old → new` rows, then "+N more changes".
 * Click opens the suggestion.
 */
function InlineDiff({ item, onOpen, motion }: { item: SuggestionItem; onOpen?: () => void; motion?: MotionKind }) {
  const entering = motion === "enter";
  const shown = item.changes.slice(0, INLINE_ROWS);
  const more = item.changes.length - shown.length;
  return (
    <button
      type="button"
      onClick={e => {
        e.stopPropagation();
        onOpen?.();
      }}
      onPointerDown={e => e.stopPropagation()}
      disabled={!onOpen}
      aria-label={`Suggested change by ${item.agentName} (${item.tag})`}
      className={cn(
        "nodrag nopan absolute top-[108px] left-1/2 z-10 flex w-[200px] -translate-x-1/2 cursor-pointer flex-col gap-1 rounded-md border border-ai/60 bg-surface p-1.5 text-left shadow-sm disabled:cursor-default",
        entering && "tx-diff-enter",
      )}
    >
      <span className="flex items-center justify-between gap-1">
        <span className="rounded bg-ai-soft px-1 text-[10px] font-semibold text-ai">{item.tag}</span>
        <MoreChip count={item.moreCount} />
      </span>
      <ReasonNote rationales={item.rationales} className="w-full" />
      <ul className="flex flex-col gap-0.5 font-mono text-[10px] text-ink">
        {shown.map(c => (
          <li key={c.label} className="flex min-w-0 flex-col">
            <span className="truncate text-ink-2">{c.label}</span>
            <span className="flex min-w-0 items-center gap-1">
              <span className="min-w-0 truncate text-err line-through" title={c.before}>
                {truncateValue(c.beforeShort)}
              </span>
              <span className="shrink-0 text-ink-3">→</span>
              <span className={cn("min-w-0 truncate text-ok", entering && "tx-value-flash")} title={c.after}>
                {truncateValue(c.afterShort)}
              </span>
            </span>
          </li>
        ))}
      </ul>
      {more > 0 ? <span className="text-[10px] text-ink-3">+{more} more changes</span> : null}
    </button>
  );
}

const RUN_BORDER: Record<RunTone, string> = {
  running: "border-agent animate-pulse",
  completed: "border-ok",
  error: "border-err",
  paused: "border-warn",
  idle: "border-line-strong",
};

/** Hover card for the run chip: state, row counts and where the run came from. */
function RunTooltip({ run }: { run: RunBadge }) {
  return (
    <div
      role="tooltip"
      className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-1 hidden -translate-x-1/2 flex-col gap-1 rounded-md border border-line bg-raised p-2 text-[11px] whitespace-nowrap text-ink shadow-lg group-hover:flex"
    >
      <span>{run.state}</span>
      {run.source === "agent" ? (
        <span className="w-fit rounded bg-ai-soft px-1 text-[10px] font-semibold text-ai">Agent run</span>
      ) : null}
    </div>
  );
}

const KIND_RANK: Record<Annotation["kind"], number> = { note: 1, explanation: 2, warning: 3 };
const KIND_LABEL: Record<Annotation["kind"], string> = {
  explanation: "Explanation",
  note: "Note",
  warning: "Warning",
};

function AnnotationKindIcon({ kind, size }: { kind: Annotation["kind"]; size: number }) {
  if (kind === "warning") return <AlertTriangle size={size} aria-hidden="true" />;
  if (kind === "note") return <MessageSquareText size={size} aria-hidden="true" />;
  return <Info size={size} aria-hidden="true" />;
}

interface AnnotationMarkerProps {
  displayName: string;
  annotations: Annotation[];
  onOpenMessage?: (annotation: Annotation) => void;
  onResolve?: (id: string) => void;
}

/** Count marker on a node; click opens a popover with the annotation texts. */
function AnnotationMarker({ displayName, annotations, onOpenMessage, onResolve }: AnnotationMarkerProps) {
  const [open, setOpen] = useState(false);
  const top = annotations.reduce<Annotation["kind"]>(
    (best, a) => (KIND_RANK[a.kind] > KIND_RANK[best] ? a.kind : best),
    annotations[0].kind,
  );
  const allDraft = annotations.every(a => a.status === "draft");
  const count = annotations.length;

  return (
    <div
      className="nodrag nopan absolute -bottom-1 -right-4 z-10"
      onClick={e => e.stopPropagation()}
      onPointerDown={e => e.stopPropagation()}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-label={`${count} annotation${count === 1 ? "" : "s"} on ${displayName}`}
        onClick={() => setOpen(o => !o)}
        className={cn(
          "flex h-5 cursor-pointer items-center gap-1 rounded-full border bg-surface px-1.5 text-[10px] font-semibold text-ink shadow-sm",
          allDraft ? "border-dashed border-line-strong text-ink-2 opacity-80" : "border-ai",
        )}
      >
        <AnnotationKindIcon kind={top} size={11} />
        <span>{count}</span>
      </button>
      {open ? (
        <div
          role="dialog"
          aria-label={`Annotations on ${displayName}`}
          className="absolute top-0 left-full z-30 ml-2 flex max-h-[320px] w-[280px] flex-col gap-2 overflow-auto rounded-lg border border-line bg-raised p-3 text-left text-ink shadow-lg"
        >
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-semibold">Annotations</span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close annotations"
              className="cursor-pointer text-[11px] text-ink-3 hover:text-ink"
            >
              Close
            </button>
          </div>
          <ul className="flex flex-col gap-2">
            {annotations.map(a => (
              <li key={a.id} className="flex flex-col gap-1 border-t border-line pt-2 first:border-t-0 first:pt-0">
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-ink-3">
                  <span className="font-medium text-ink-2">{a.author.name}</span>
                  <span>· {KIND_LABEL[a.kind]}</span>
                  {a.status === "draft" ? (
                    <span className="rounded border border-dashed border-line-strong px-1">Draft</span>
                  ) : null}
                </div>
                {/* Plain text only: React escapes it, line breaks are kept. */}
                <p className="text-[12px] leading-snug break-words whitespace-pre-wrap text-ink">{a.text}</p>
                {onOpenMessage || onResolve ? (
                  <div className="flex gap-3 text-[11px]">
                    {onOpenMessage ? (
                      <button
                        type="button"
                        onClick={() => onOpenMessage(a)}
                        className="cursor-pointer text-agent hover:underline"
                      >
                        Open in chat
                      </button>
                    ) : null}
                    {onResolve ? (
                      <button
                        type="button"
                        onClick={() => onResolve(a.id)}
                        className="cursor-pointer text-ink-2 hover:text-ink hover:underline"
                      >
                        Resolve
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/** Texera-style operator: 60x60 square, icon, type above, display name below, gray port handles. */
export function OperatorNode({ data, selected }: NodeProps<OperatorFlowNode>) {
  const remote = data.remoteSelections;
  const remoteColor = remote[0]?.color;
  const suggestion = data.suggestion;
  const previewKind = suggestion?.kind;
  const ghost = data.ghost === true;
  const draft = suggestion?.draft === true;
  const outline = selected
    ? "0 0 0 2px var(--color-agent)"
    : previewKind === "modified"
      ? "0 0 0 2px var(--color-ai)"
      : data.highlighted
        ? "0 0 0 3px color-mix(in srgb, var(--color-agent) 45%, transparent)"
        : remoteColor
          ? `0 0 0 3px ${remoteColor}`
          : undefined;
  const borderClass =
    previewKind === "added"
      ? "border-dashed border-ai"
      : previewKind === "removed"
        ? "border-dashed border-err"
        : "border-node-line";
  const lockTitle = data.lock ? `Texera is editing this (${data.lock.holderLabel})` : undefined;
  const annotations = !ghost && data.annotations && data.annotations.length > 0 ? data.annotations : null;
  const run = data.run;
  // Run tone colors the border unless a suggestion already styles it.
  const runBorder = run && !previewKind ? RUN_BORDER[run.tone] : undefined;
  const openable = suggestion && data.onOpenSuggestion ? data.onOpenSuggestion : undefined;
  const motion = data.motion;

  return (
    <div
      className={cn(
        "group relative h-[60px] w-[60px]",
        data.disabled && "opacity-50",
        ghost && "cursor-pointer",
        ghost && motion === "enter" && "tx-ghost-enter",
        motion === "leave" && "tx-leave tx-leaving",
      )}
      style={data.dimmed ? { opacity: 0.25 } : undefined}
      onClick={ghost && openable ? () => openable() : undefined}
    >
      <div className="pointer-events-none absolute -top-[18px] left-1/2 -translate-x-1/2 text-[10px] whitespace-nowrap text-ink-3">
        {data.typeLabel}
      </div>

      {remote.length > 0 && !selected && (
        <div
          className="pointer-events-none absolute -top-[38px] left-1/2 -translate-x-1/2 rounded px-1.5 text-[10px] font-medium whitespace-nowrap text-white"
          style={{ background: remoteColor }}
        >
          {remote.map(r => r.name).join(", ")}
        </div>
      )}

      <div
        className={cn(
          "relative grid h-[60px] w-[60px] place-items-center overflow-hidden rounded-[var(--op-radius)] border-2 shadow-[0_1px_3px_rgb(0_0_0/0.25)] transition-[background-color,box-shadow]",
          runBorder ?? borderClass,
          selected ? "bg-agent-soft" : "tx-op-tile",
          ghost && draft && "tx-suggestion-draft",
          previewKind === "removed" && motion === "enter" && "tx-removed-shake",
        )}
        style={{ ...(outline ? { boxShadow: outline } : null), ...categoryStyle(data.category) }}
      >
        {/* Category stripe along the top edge (source, clean, transform, …). */}
        {data.category ? (
          <span aria-hidden="true" className="absolute inset-x-0 top-0 h-[4px] bg-[var(--op-cat)]" />
        ) : null}
        <span className={cn("grid place-items-center", ghost && "opacity-70")}>
          <OperatorIcon key={data.operatorType} operatorType={data.operatorType} size={35} />
        </span>
      </div>

      {/* One-off sparkle ring when a ghost first appears. */}
      {ghost && motion === "enter" ? (
        <span
          aria-hidden="true"
          className="tx-sparkle pointer-events-none absolute inset-[-6px] rounded-[calc(var(--op-radius)+6px)] border-2 border-ai"
        />
      ) : null}

      {/* Ghost became a real operator: the dashed outline hands over to a solid one with a glow that fades. */}
      {motion === "materialize" ? (
        <>
          <span
            aria-hidden="true"
            className="tx-materialize-dashed pointer-events-none absolute inset-[-4px] rounded-[calc(var(--op-radius)+4px)] border-2 border-dashed border-ai"
          />
          <span
            aria-hidden="true"
            className="tx-materialize-glow pointer-events-none absolute inset-[-4px] rounded-[calc(var(--op-radius)+4px)] border-2 border-ai"
          />
        </>
      ) : null}

      {data.inputPorts.map((id, i) => (
        <Handle
          key={`in-${id}`}
          id={id}
          type="target"
          position={Position.Left}
          style={portTop(i, data.inputPorts.length)}
        />
      ))}
      {data.outputPorts.map((id, i) => (
        <Handle
          key={`out-${id}`}
          id={id}
          type="source"
          position={Position.Right}
          style={portTop(i, data.outputPorts.length)}
        />
      ))}

      {data.pin && data.pin.count > 0 && (
        <button
          type="button"
          onClick={e => {
            e.stopPropagation();
            data.onOpenPin?.();
          }}
          title={`${data.pin.count} comment${data.pin.count === 1 ? "" : "s"}`}
          aria-label={`Open comments on ${data.displayName}`}
          className="nodrag absolute -top-8 -right-7 flex cursor-pointer items-center gap-1 rounded-full rounded-bl-none border-2 border-surface bg-agent py-0.5 pr-2 pl-0.5 text-on-accent shadow-md transition hover:scale-110"
        >
          <span
            className="grid size-[18px] place-items-center rounded-full text-[9px] font-semibold text-white"
            style={{ background: data.pin.color }}
          >
            {data.pin.name.slice(0, 1).toUpperCase()}
          </span>
          <span className="text-[11px] font-semibold">{data.pin.count}</span>
        </button>
      )}

      {lockTitle ? (
        <span
          role="img"
          aria-label={lockTitle}
          title={lockTitle}
          className="absolute -top-2 -left-2 z-10 grid size-5 place-items-center rounded-full border border-lock bg-lock-soft text-lock shadow-sm"
        >
          <Lock size={11} aria-hidden="true" />
        </span>
      ) : null}

      {annotations ? (
        <AnnotationMarker
          displayName={data.displayName}
          annotations={annotations}
          onOpenMessage={data.onOpenAnnotationMessage}
          onResolve={data.onResolveAnnotation}
        />
      ) : null}

      {/* Ghost: who suggested it, from where. Removed: the tag, with the suggestion's number. */}
      {ghost && suggestion ? (
        <div className="pointer-events-none absolute top-[88px] left-1/2 flex -translate-x-1/2 flex-col items-center gap-0.5">
          <span className="rounded bg-ai-soft px-1.5 text-[10px] font-semibold whitespace-nowrap text-ai">
            {`+ suggested by ${suggestion.agentName} · ${suggestion.tag}`}
          </span>
          {suggestion.originLabel ? (
            <span className="text-[10px] whitespace-nowrap text-ink-3">{suggestion.originLabel}</span>
          ) : null}
          <MoreChip count={suggestion.moreCount} />
          <ReasonNote
            rationales={suggestion.rationales}
            className="mt-0.5 rounded-md border border-ai/50 bg-surface/95 px-1.5 py-1 shadow-sm"
          />
        </div>
      ) : null}

      {!ghost && previewKind === "removed" && suggestion ? (
        <div className="pointer-events-none absolute top-[88px] left-1/2 flex -translate-x-1/2 flex-col items-center gap-0.5">
          <span className="flex items-center gap-1 whitespace-nowrap">
            <span className="rounded bg-err/10 px-1.5 text-[10px] font-semibold text-err">Will be removed</span>
            <span className="text-[10px] text-ink-2">{suggestion.tag}</span>
            <MoreChip count={suggestion.moreCount} />
          </span>
          <ReasonNote
            rationales={suggestion.rationales}
            className="mt-0.5 rounded-md border border-err/30 bg-surface/95 px-1.5 py-1 shadow-sm"
          />
        </div>
      ) : null}

      {!ghost && previewKind === "modified" && suggestion ? (
        <InlineDiff item={suggestion} onOpen={openable} motion={motion} />
      ) : null}

      {suggestion ? <PreviewTooltip preview={suggestion} /> : null}

      {run ? (
        <div className="group absolute top-[86px] left-1/2 -translate-x-1/2 rounded bg-surface/90 px-1.5 font-mono text-[10px] whitespace-nowrap text-ink-2">
          {run.chip}
          {run.source === "agent" ? (
            <span className="ml-1 text-ai" aria-hidden="true">
              ●
            </span>
          ) : null}
          <RunTooltip run={run} />
        </div>
      ) : null}

      {run?.error ? (
        <span
          role="img"
          aria-label={`Error: ${run.error}`}
          className="group absolute -bottom-1 -left-2 z-10 grid size-5 place-items-center rounded-full border border-err bg-surface text-err shadow-sm"
        >
          <AlertCircle size={12} aria-hidden="true" />
          <span className="pointer-events-none absolute bottom-full left-0 z-20 mb-1 hidden w-[220px] rounded-md border border-line bg-raised p-2 text-left text-[11px] break-words whitespace-pre-wrap text-err shadow-lg group-hover:block">
            {run.error}
          </span>
        </span>
      ) : null}

      {data.onRunToOperator ? (
        <button
          type="button"
          onClick={e => {
            e.stopPropagation();
            data.onRunToOperator?.();
          }}
          disabled={data.runInFlight}
          aria-label={`Run up to ${data.displayName}`}
          title="Run up to here"
          className="nodrag absolute -top-9 left-1/2 z-10 grid size-6 -translate-x-1/2 cursor-pointer place-items-center rounded-full border border-line-strong bg-surface text-agent opacity-0 shadow-sm transition group-hover:opacity-100 focus-visible:opacity-100 disabled:cursor-not-allowed disabled:opacity-0"
        >
          <Play size={11} aria-hidden="true" />
        </button>
      ) : null}

      <div className="pointer-events-none absolute top-[66px] left-1/2 flex -translate-x-1/2 flex-col items-center">
        <div className="max-w-[140px] truncate text-[13px] whitespace-nowrap text-ink">{data.displayName}</div>
      </div>
    </div>
  );
}

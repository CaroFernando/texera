import { EdgeLabelRenderer, getSmoothStepPath, type EdgeProps } from "@xyflow/react";
import type { PreviewFlowEdge } from "./preview-mapping";

/**
 * Dashed link of a suggestion: accent for added links (animated for live drafts), red for removed ones.
 * Click opens the suggestion. Motion: a new added link draws itself; a new removed link shakes; a leaving ghost
 * link fades out (non-interactive).
 */
export function PreviewEdge({
  sourceX,
  sourceY,
  sourcePosition,
  targetX,
  targetY,
  targetPosition,
  data,
}: EdgeProps<PreviewFlowEdge>) {
  const [path, labelX, labelY] = getSmoothStepPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });
  const removed = data?.kind === "removed";
  const draft = data?.draft === true;
  const clickable = Boolean(data?.onOpen);
  const motion = data?.motion;
  const groupClass = [
    "tx-preview-edge",
    motion === "leave" && "tx-edge-leave",
    motion === "enter" && removed && "tx-removed-shake",
  ]
    .filter(Boolean)
    .join(" ");
  const reason = data?.reason ?? null;
  return (
    <>
      <g
        className={groupClass}
        style={{ opacity: data?.dimmed ? 0.25 : undefined, cursor: clickable ? "pointer" : undefined }}
        onClick={clickable ? () => data?.onOpen?.() : undefined}
      >
        {/* Wide transparent hit area so the hover tooltip and the click are easy to reach. */}
        <path d={path} fill="none" stroke="transparent" strokeWidth={14} />
        <path
          d={path}
          fill="none"
          strokeWidth={2}
          strokeDasharray="6 4"
          className={removed ? "tx-preview-edge-removed" : draft ? "tx-preview-edge-draft" : "tx-preview-edge-added"}
        />
        {motion === "enter" && !removed ? (
          // One-off solid trace that draws itself source → target, then fades into the dashed link underneath.
          <path d={path} pathLength={1} fill="none" strokeWidth={2} className="tx-edge-draw" aria-hidden="true" />
        ) : null}
        <title>{data?.rationale ?? ""}</title>
      </g>
      {reason ? (
        <EdgeLabelRenderer>
          {/* The link's own reasoning, always visible at its midpoint. */}
          <p
            data-testid="suggestion-reason"
            title={reason}
            className="pointer-events-none absolute line-clamp-2 w-[160px] rounded-md border border-agent/40 bg-surface/95 px-1.5 py-1 text-[10.5px] leading-snug text-ink-2 shadow-sm"
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              opacity: data?.dimmed ? 0.25 : undefined,
            }}
          >
            <span className="font-semibold text-agent">Why: </span>
            {reason}
          </p>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}

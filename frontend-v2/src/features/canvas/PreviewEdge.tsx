import { getSmoothStepPath, type EdgeProps } from "@xyflow/react";
import type { PreviewFlowEdge } from "./preview-mapping";

/**
 * Dashed link of a suggestion: accent for added links (animated for live drafts), red for removed ones.
 * Click opens the suggestion.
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
  const [path] = getSmoothStepPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition });
  const removed = data?.kind === "removed";
  const draft = data?.draft === true;
  const clickable = Boolean(data?.onOpen);
  return (
    <g
      className="tx-preview-edge"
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
      <title>{data?.rationale ?? ""}</title>
    </g>
  );
}

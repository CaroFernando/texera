import { getSmoothStepPath, type EdgeProps } from "@xyflow/react";
import type { PreviewFlowEdge } from "./preview-mapping";

/** Dashed link of the proposal preview: animated accent for added links, red for removed ones. */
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
  return (
    <g className="tx-preview-edge">
      {/* Wide transparent hit area so the hover tooltip is easy to reach. */}
      <path d={path} fill="none" stroke="transparent" strokeWidth={14} />
      <path
        d={path}
        fill="none"
        strokeWidth={2}
        strokeDasharray="6 4"
        className={removed ? "tx-preview-edge-removed" : "tx-preview-edge-added"}
      />
      <title>{data?.rationale ?? ""}</title>
    </g>
  );
}

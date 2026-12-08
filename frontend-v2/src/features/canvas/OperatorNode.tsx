import { useState, type CSSProperties } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { Box } from "lucide-react";
import { cn } from "@/components/ui/cn";
import type { OperatorFlowNode } from "./flow-mapping";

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

/** Ports are spread evenly down the side of the square. */
function portTop(index: number, count: number): CSSProperties {
  return { top: `${((index + 1) / (count + 1)) * 100}%` };
}

/** Texera-style operator: 60x60 square, icon, type above, display name below, gray port handles. */
export function OperatorNode({ data, selected }: NodeProps<OperatorFlowNode>) {
  const remote = data.remoteSelections;
  const remoteColor = remote[0]?.color;
  const outline = selected
    ? "0 0 0 2px var(--color-agent)"
    : data.highlighted
      ? "0 0 0 3px color-mix(in srgb, var(--color-agent) 45%, transparent)"
      : remoteColor
        ? `0 0 0 3px ${remoteColor}`
        : undefined;

  return (
    <div className={cn("relative h-[60px] w-[60px]", data.disabled && "opacity-50")}>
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
          "grid h-[60px] w-[60px] place-items-center rounded-[var(--op-radius)] border-2 border-line-strong transition-[background-color,box-shadow]",
          selected ? "bg-agent-soft" : "bg-surface hover:bg-paper",
        )}
        style={{ boxShadow: outline }}
      >
        <OperatorIcon key={data.operatorType} operatorType={data.operatorType} size={35} />
      </div>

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

      <div className="pointer-events-none absolute top-[66px] left-1/2 flex -translate-x-1/2 flex-col items-center">
        <div className="max-w-[140px] truncate text-[13px] whitespace-nowrap text-ink">{data.displayName}</div>
      </div>
    </div>
  );
}

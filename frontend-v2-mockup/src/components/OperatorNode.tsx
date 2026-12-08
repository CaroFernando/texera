/*
 * Operator node that keeps the current Texera look (joint-ui.service.ts):
 * 60×60 white rounded square, 35px operator icon, operator type above in small gray,
 * display name below, gray port dots with tuple counts, border color = execution state.
 * v2 additions are small badges around the square so the familiar shape stays intact.
 */
import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import { Lock, Sparkles } from "lucide-react";
import { ACTORS, CATALOG, type OpNode } from "@/mock/data";
import { Avatar, OpImage, cn } from "./ui";

export type OpNodeData = {
  op: OpNode;
  ghost?: "add" | "modify";
  ghostProps?: Record<string, string>;
  selectedBy: string[]; // remote actors who selected it
  agentFocus: boolean;
  lockedBy?: string;
  explain: boolean;
  highlighted: boolean;
  threadCount: number;
  threadAuthors: string[];
  showThreads: boolean;
  onOpenThread?: (id: string) => void;
};

export type OpFlowNode = Node<OpNodeData, "op">;

/** Same state colors as JointUIService.changeOperatorState. */
const STATE = {
  idle: { border: "var(--tx-op-border)", text: "", label: "" },
  ready: { border: "var(--tx-op-ready)", text: "var(--tx-op-ready)", label: "Ready" },
  running: { border: "var(--tx-op-running)", text: "var(--tx-op-running)", label: "Running" },
  done: { border: "var(--tx-op-done)", text: "var(--tx-op-done)", label: "Completed" },
  error: { border: "var(--tx-err)", text: "var(--tx-err)", label: "Failed" },
} as const;

export function OperatorNode({ data, selected }: NodeProps<OpFlowNode>) {
  const { op, ghost } = data;
  const meta = CATALOG[op.type];
  const st = ghost ? STATE.idle : STATE[op.status ?? "idle"];
  const latest = op.annotations[op.annotations.length - 1];
  const remote = data.selectedBy[0];

  const outline = data.agentFocus
    ? "0 0 0 3px var(--tx-accent)"
    : selected
      ? "0 0 0 2px var(--tx-accent)"
      : data.highlighted
        ? "0 0 0 3px color-mix(in srgb, var(--tx-accent) 35%, transparent)"
        : remote
          ? `0 0 0 3px ${ACTORS[remote].color}`
          : undefined;

  const border = ghost ? "var(--tx-accent)" : data.lockedBy ? "var(--tx-lock)" : st.border;

  return (
    <div className="group/op relative h-[60px] w-[60px]">
      {/* operator type, above the square (".texera-operator-friendly-name") */}
      <div className="absolute -top-[18px] left-1/2 -translate-x-1/2 text-[10px] whitespace-nowrap text-[var(--tx-op-friendly)]">
        {meta?.name}
      </div>

      {/* who else has it selected */}
      {remote && !selected && (
        <div
          className="absolute -top-[38px] left-1/2 -translate-x-1/2 rounded px-1.5 text-[10px] font-medium whitespace-nowrap text-white"
          style={{ background: ACTORS[remote].color }}
        >
          {ACTORS[remote].name.split(" ")[0]}
        </div>
      )}

      {/* the square */}
      <div
        className={cn(
          "grid h-[60px] w-[60px] place-items-center rounded-[var(--op-radius)] border-2 transition-[background-color,box-shadow]",
          data.agentFocus && "agent-pulse",
          ghost && "border-dashed",
          ghost === "add"
            ? "bg-agent-soft"
            : selected
              ? "bg-[var(--tx-op-selected)]"
              : "bg-[var(--tx-op-fill)] hover:bg-[var(--tx-op-hover)]"
        )}
        style={{ borderColor: border, boxShadow: outline }}
      >
        <OpImage type={op.type} size={35} className={ghost === "add" ? "opacity-70" : undefined} />
      </div>

      {/* ports: gray dots, tuple counts beside them in the state color */}
      <Handle type="target" position={Position.Left} />
      <Handle type="source" position={Position.Right} />
      {op.rows && !ghost && op.type !== "csv" && (
        <span className="absolute top-[13px] right-[68px] font-mono text-[11px]" style={{ color: st.text || "var(--tx-ink-3)" }}>
          {op.rows.in.toLocaleString()}
        </span>
      )}
      {op.rows && !ghost && (
        <span className="absolute top-[13px] left-[68px] font-mono text-[11px]" style={{ color: st.text || "var(--tx-ink-3)" }}>
          {op.rows.out.toLocaleString()}
        </span>
      )}

      {/* Texera's own markers (assets/svg): view result and result cache */}
      {(op.viewResult || op.markedForReuse) && !ghost && (
        <div className="absolute -bottom-[2px] left-[64px] flex items-center gap-1">
          {op.viewResult && (
            <img src="/icons/operator-view-result.svg" alt="" title="Result is shown" className="h-[16px] w-[16px] dark:[filter:invert(1)_hue-rotate(180deg)]" />
          )}
          {op.markedForReuse && (
            <img
              src={op.cacheValid ? "/icons/operator-reuse-cache-valid.svg" : "/icons/operator-reuse-cache-invalid.svg"}
              alt=""
              title={op.cacheValid ? "Result cache valid" : "Result cache invalid"}
              className="h-[14px] w-[14px] dark:[filter:invert(1)_hue-rotate(180deg)]"
            />
          )}
        </div>
      )}

      {/* v2 badges on the corners */}
      {op.annotations.length > 0 && !ghost && (
        <span
          title={`${op.annotations.length} explanation(s)`}
          className="absolute -top-2 -left-2 flex h-[18px] min-w-[18px] items-center justify-center gap-0.5 rounded-full bg-agent px-1 text-[10px] font-semibold text-on-accent shadow"
        >
          <Sparkles size={10} />
          {op.annotations.length > 1 && op.annotations.length}
        </span>
      )}
      {data.lockedBy && (
        <span
          title="Locked while a suggestion is pending"
          className="absolute -bottom-2 -left-2 grid h-[18px] w-[18px] place-items-center rounded-full bg-lock text-on-accent shadow"
        >
          <Lock size={10} />
        </span>
      )}
      {data.showThreads && data.threadCount > 0 && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            data.onOpenThread?.(op.id);
          }}
          title={`${data.threadCount} comments`}
          className="nodrag absolute -top-9 -right-7 flex cursor-pointer items-center gap-1 rounded-full rounded-bl-none border-2 border-surface bg-agent py-0.5 pr-2 pl-0.5 shadow-md transition hover:scale-110"
        >
          <Avatar id={data.threadAuthors[0]} size={18} />
          <span className="text-[11px] font-semibold text-on-accent">{data.threadCount}</span>
        </button>
      )}

      {/* below the square: display name, state, v2 notes */}
      <div className="absolute top-[68px] left-1/2 flex -translate-x-1/2 flex-col items-center gap-0.5">
        <div className="text-[14px] whitespace-nowrap text-[var(--tx-op-name)]">{op.label}</div>
        {st.label && (
          <div className="text-[12px] whitespace-nowrap" style={{ color: st.text }}>
            {st.label}
          </div>
        )}
        {ghost === "add" && <div className="text-[11px] font-medium whitespace-nowrap text-agent">+ suggested by {ACTORS.texera.name}</div>}
        {ghost === "modify" && data.ghostProps && (
          <div className="mt-0.5 rounded-md border border-agent/40 bg-agent-soft px-2 py-1 font-mono text-[10.5px] leading-snug whitespace-nowrap">
            {Object.entries(data.ghostProps).map(([k, v]) => (
              <div key={k}>
                <span className="text-err line-through">{op.props[k]}</span>
                <br />
                <span className="text-ok">{v}</span>
              </div>
            ))}
          </div>
        )}
        {data.lockedBy && <div className="text-[10.5px] whitespace-nowrap text-lock">locked · {ACTORS[data.lockedBy].name}'s suggestion</div>}
        {data.explain && latest && (
          <div className="pop-in mt-1 w-[230px] rounded-lg border border-agent/30 bg-surface p-2 text-[11.5px] leading-snug text-ink-2 shadow-md">
            <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-ink">
              <Avatar id={latest.by} size={16} /> {ACTORS[latest.by].name}
              <span className="font-normal text-ink-3">· why this exists</span>
            </div>
            {latest.text}
          </div>
        )}
      </div>
    </div>
  );
}

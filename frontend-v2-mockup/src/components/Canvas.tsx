import {
  Background,
  Controls,
  ReactFlow,
  ViewportPortal,
  MarkerType,
  useEdgesState,
  useReactFlow,
  useNodesState,
  type Edge,
  type NodeChangeset,
} from "@xyflow/react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Eye, MousePointer2 } from "lucide-react";
import { ACTORS, type Msg } from "@/mock/data";
import { now, pendingProposal, uid, useStore } from "@/store";
import { onUserMessage } from "@/sim/agent";
import { OperatorNode, type OpFlowNode } from "./OperatorNode";
import { cn } from "./ui";

const nodeTypes = { op: OperatorNode };

/** Mock: Ben has the Filter selected. Real version comes from awareness. */
const REMOTE_SELECTION: Record<string, string[]> = { "filter-1": ["ben"] };

export function Canvas({
  showThreads = false,
  commentMode = false,
  onComment,
  onOpenThread,
  children,
}: {
  showThreads?: boolean;
  /** Figma-style comment tool: click the canvas or an operator to start a thread there. */
  commentMode?: boolean;
  onComment?: (msg: Msg) => void;
  onOpenThread?: (id: string) => void;
  children?: ReactNode;
}) {
  const s = useStore();
  const proposal = pendingProposal(s);

  const built = useMemo(() => {
    const threadCounts: Record<string, number> = {};
    const threadAuthors: Record<string, string[]> = {};
    s.messages.forEach((m) => {
      if (!m.anchor || m.kind !== "msg") return;
      threadCounts[m.anchor] = (threadCounts[m.anchor] ?? 0) + 1;
      const a = (threadAuthors[m.anchor] ??= []);
      if (!a.includes(m.author)) a.push(m.author);
    });
    const nodes: OpFlowNode[] = s.nodes.map((op) => {
      const mod = proposal?.changes.find((c) => c.kind === "modify" && c.nodeId === op.id);
      return {
        id: op.id,
        type: "op",
        position: { x: op.x, y: op.y },
        selected: s.selection.includes(op.id),
        data: {
          op,
          ghost: mod ? "modify" : undefined,
          ghostProps: mod && mod.kind === "modify" ? mod.props : undefined,
          selectedBy: REMOTE_SELECTION[op.id] ?? [],
          agentFocus: s.agent.focus === op.id && s.agent.status !== "idle",
          lockedBy: proposal?.locks.includes(op.id) ? proposal.by : undefined,
          explain: s.explain,
          highlighted: s.hover.includes(op.id),
          threadCount: threadCounts[op.id] ?? 0,
          threadAuthors: threadAuthors[op.id] ?? [],
          showThreads,
          onOpenThread,
        },
      };
    });
    proposal?.changes.forEach((c) => {
      if (c.kind !== "add") return;
      nodes.push({
        id: c.node.id,
        type: "op",
        position: { x: c.node.x, y: c.node.y },
        draggable: false,
        selectable: false,
        data: {
          op: { ...c.node, annotations: [{ id: "g", by: proposal.by, text: c.rationale }] },
          ghost: "add",
          selectedBy: [],
          agentFocus: false,
          explain: true,
          highlighted: false,
          threadCount: 0,
          threadAuthors: [],
          showThreads: false,
        },
      });
    });
    const removed = new Set(proposal?.linksRemove ?? []);
    const edges: Edge[] = s.links.map((l) => ({
      id: l.id,
      source: l.source,
      target: l.target,
      type: "smoothstep",
      markerEnd: { type: MarkerType.ArrowClosed, color: removed.has(l.id) ? "var(--tx-err)" : "var(--tx-link)", width: 16, height: 16 },
      style: removed.has(l.id) ? { stroke: "var(--tx-err)", strokeDasharray: "4 4", opacity: 0.6 } : undefined,
    }));
    proposal?.linksAdd.forEach((l) =>
      edges.push({
        id: l.id,
        source: l.source,
        target: l.target,
        type: "smoothstep",
        animated: true,
        markerEnd: { type: MarkerType.ArrowClosed, color: "var(--tx-accent)", width: 16, height: 16 },
        style: { stroke: "var(--tx-accent)", strokeDasharray: "5 4" },
      })
    );
    return { nodes, edges };
  }, [s.nodes, s.links, s.selection, s.hover, s.explain, s.agent, s.messages, proposal, showThreads, onOpenThread]);

  const [nodes, setNodes, onNodesChange] = useNodesState<OpFlowNode>([]);
  const [edges, setEdges] = useEdgesState<Edge>([]);

  useEffect(() => {
    setNodes((prev) => {
      const m = new Map(prev.map((n) => [n.id, n]));
      return built.nodes.map((b) => ({ ...m.get(b.id), ...b, measured: m.get(b.id)?.measured }));
    });
    setEdges(built.edges);
  }, [built, setNodes, setEdges]);

  const handleChanges = (changes: NodeChangeset<OpFlowNode>) => {
    const list = changes.toArray();
    onNodesChange(changes);
    for (const c of list) {
      if (c.type === "position" && c.position && s.nodes.some((n) => n.id === c.id)) s.moveNode(c.id, c.position.x, c.position.y);
    }
    // Selection flows one way: user "select" changes update the store; the store drives `selected` on nodes.
    const sel = list.filter((c) => c.type === "select");
    if (sel.length) {
      const cur = new Set(useStore.getState().selection);
      for (const c of sel) if (c.type === "select") (c.selected ? cur.add(c.id) : cur.delete(c.id));
      s.setSelection([...cur]);
    }
  };

  /* ---- follow mode: keep the followed actor in view ---- */
  const { setCenter, screenToFlowPosition } = useReactFlow();
  const followTarget =
    s.follow === "texera" || ACTORS[s.follow ?? ""]?.kind === "agent"
      ? s.nodes.find((n) => n.id === s.agent.focus)
      : s.follow
        ? s.remoteCursors[s.follow]
        : undefined;
  const fx = followTarget ? ("label" in followTarget ? followTarget.x + 30 : followTarget.x) : undefined;
  const fy = followTarget ? ("label" in followTarget ? followTarget.y + 30 : followTarget.y) : undefined;
  useEffect(() => {
    if (fx === undefined || fy === undefined) return;
    void setCenter(fx, fy, { zoom: 1.05, duration: 600 });
  }, [fx, fy, setCenter]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && s.follow && s.setFollow(null);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  });

  /* ---- comment tool (Figma): click to start a thread at that spot ---- */
  const mouse = useRef({ sx: 0, sy: 0 });
  const wrap = useRef<HTMLDivElement>(null);
  const [chatAt, setChatAt] = useState<{ x: number; y: number } | null>(null);
  const [chatText, setChatText] = useState("");
  const openCommentAt = (sx: number, sy: number) => {
    const r = wrap.current?.getBoundingClientRect();
    if (!r) return;
    mouse.current = { sx, sy };
    setChatAt({ x: sx - r.left, y: sy - r.top });
  };
  const sendCursorChat = () => {
    const text = chatText.trim();
    setChatAt(null);
    setChatText("");
    if (!text) return;
    const p = screenToFlowPosition({ x: mouse.current.sx, y: mouse.current.sy });
    const near = s.nodes
      .map((n) => ({ n, d: Math.hypot(n.x + 30 - p.x, n.y + 30 - p.y) }))
      .sort((a, b) => a.d - b.d)[0];
    const anchor = near && near.d < 280 ? near.n.id : undefined;
    const mention = /@texera/i.test(text);
    const msg: Msg = {
      id: uid("m"),
      kind: "msg" as const,
      author: "me",
      at: now(),
      anchor,
      parts: mention
        ? [{ t: "mention" as const, id: "texera" }, { t: "text" as const, v: text.replace(/@texera/i, "") }]
        : [{ t: "text" as const, v: text }],
    };
    s.pushMessage(msg);
    onComment?.(msg);
    if (mention) void onUserMessage(msg);
  };

  return (
    <div
      ref={wrap}
      className={cn(
        "relative h-full w-full bg-canvas",
        commentMode && "[&_.react-flow__node]:!cursor-crosshair [&_.react-flow__pane]:!cursor-crosshair"
      )}
      onMouseMove={(e) => (mouse.current = { sx: e.clientX, sy: e.clientY })}
    >
      {s.follow && (
        <div className="pointer-events-none absolute inset-0 z-20 border-[3px]" style={{ borderColor: ACTORS[s.follow].color }}>
          <div
            className="pointer-events-auto absolute top-0 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-b-lg px-3 py-1 text-[12px] font-medium text-white"
            style={{ background: ACTORS[s.follow].color }}
          >
            <Eye size={13} /> Following {ACTORS[s.follow].name}
            <button className="cursor-pointer opacity-80 hover:opacity-100" onClick={() => s.setFollow(null)}>
              · Esc to stop
            </button>
          </div>
        </div>
      )}
      {chatAt && (
        <div className="pop-in absolute z-30 flex items-start gap-1" style={{ left: chatAt.x, top: chatAt.y }}>
          <MousePointer2 size={18} fill={ACTORS.me.color} color="white" strokeWidth={1.5} />
          <input
            autoFocus
            value={chatText}
            onChange={(e) => setChatText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") sendCursorChat();
              if (e.key === "Escape") setChatAt(null);
            }}
            onBlur={() => setChatAt(null)}
            placeholder="Add a comment… (@Texera works too)"
            className="mt-3 w-64 rounded-xl rounded-tl-sm px-3 py-1.5 text-[13px] text-white shadow-lg outline-none placeholder:text-white/70"
            style={{ background: ACTORS.me.color }}
          />
        </div>
      )}
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={handleChanges}
        nodesDraggable={!commentMode}
        onPaneClick={commentMode ? (e) => openCommentAt(e.clientX, e.clientY) : undefined}
        onNodeClick={commentMode ? (e) => openCommentAt(e.clientX, e.clientY) : undefined}
        fitView
        fitViewOptions={{ padding: 0.3, maxZoom: 1.15 }}
        minZoom={0.3}
        proOptions={{ hideAttribution: true }}
      >
        <Background gap={22} size={1.3} color="var(--tx-canvas-grid)" />
        <Controls showInteractive={false} position="bottom-left" />
        <ViewportPortal>
          {Object.entries(s.remoteCursors).map(([actor, p]) => (
            <RemoteCursor key={actor} actor={actor} x={p.x} y={p.y} />
          ))}
        </ViewportPortal>
      </ReactFlow>
      {children}
    </div>
  );
}

function RemoteCursor({ actor, x, y }: { actor: string; x: number; y: number }) {
  const a = ACTORS[actor];
  const status = useStore((st) => st.agent.status);
  const agent = a.kind === "agent";
  return (
    <div
      className="pointer-events-none absolute z-50 flex flex-col items-start transition-transform duration-700 ease-out"
      style={{ transform: `translate(${x}px, ${y}px)` }}
    >
      <MousePointer2 size={18} fill={a.color} color="white" strokeWidth={1.5} />
      <div
        className={cn("ml-3 -mt-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap text-white shadow", agent && "rounded-[6px]")}
        style={{ background: a.color }}
      >
        {a.name.split(" ")[0]}
        {agent && status !== "idle" && <span className="font-normal opacity-85"> · {status}…</span>}
      </div>
    </div>
  );
}

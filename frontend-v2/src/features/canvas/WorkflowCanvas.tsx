import "./canvas.css";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import {
  Background,
  BackgroundVariant,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  ViewportPortal,
  useReactFlow,
  type Edge,
  type EdgeChangeset,
  type NodeChangeset,
  type OnConnect,
  type OnNodeDrag,
  type OnNodesChange,
  type OnEdgesChange,
} from "@xyflow/react";
import type * as Y from "yjs";
import { MousePointer2 } from "lucide-react";
import { addLink, moveElement, newLink, type Annotation, type Command, type Point } from "@texera-v2/protocol";
import { OperatorNode } from "./OperatorNode";
import { PreviewEdge } from "./PreviewEdge";
import {
  annotationsByOperator,
  canConnect,
  toFlowEdges,
  toFlowNodes,
  type CommentPin,
  type OperatorFlowNode,
  type RemoteSelection,
} from "./flow-mapping";
import { buildPreview, graphToContent, toPreviewEdge, type PreviewPlan } from "./preview-mapping";
import { runEdgeProps, toRunBadge, type RunStats } from "./run-stats";
import { deleteSelection, linkLockedBy } from "./graph-edits";
import { useUndo } from "./use-undo";
import { useWorkflowGraph } from "./use-workflow-graph";
import { throttle } from "./throttle";

/** Drag payload type for operators dragged from the catalog. The value is the operator type. */
export const OPERATOR_DRAG_TYPE = "application/x-texera-operator";

const MAX_ZOOM = 1.15;
const DRAG_WRITE_MS = 150;
const CURSOR_MS = 50;

const nodeTypes = { operator: OperatorNode };
const edgeTypes = { preview: PreviewEdge };
const NO_REMOTE_SELECTIONS: Record<string, RemoteSelection[]> = {};
const NO_CURSORS: RemoteCursor[] = [];
const NO_SELECTED = new Set<string>();
const NO_LOCKS: Record<string, { holderLabel: string }> = {};

export interface RemoteCursor {
  id: string;
  name: string;
  color: string;
  x: number;
  y: number;
}

export interface WorkflowCanvasProps {
  /** The workflow Y.Doc; the single source of truth for operators, links and positions. */
  doc: Y.Doc;
  /** Transaction origin for every local edit. Undo tracks only this origin. */
  origin: object;
  readOnly?: boolean;
  /** Display label per operator type (defaults to the type id). */
  typeLabels?: Record<string, string>;
  /** Selected operator ids. Owned by the parent. */
  selection: string[];
  /** Called only for user selection changes, never for prop-driven updates. */
  onSelectionChange: (ids: string[]) => void;
  remoteSelections?: Record<string, RemoteSelection[]>;
  remoteCursors?: RemoteCursor[];
  /** Pointer position in flow coordinates; null when the pointer leaves the canvas. */
  onCursorMove?: (p: Point | null) => void;
  /** Called when an operator type is dropped on the canvas, with its flow position. */
  onDropOperator?: (operatorType: string, position: Point) => void;
  /** Operators to highlight (e.g. hovered operator chips in the chat). */
  highlighted?: string[];
  /** Comment pins per operator id. */
  pins?: Record<string, CommentPin>;
  onOpenPin?: (operatorId: string) => void;
  /** Figma-style comment tool: clicks on an operator report it instead of selecting. */
  commentMode?: boolean;
  onComment?: (operatorId: string | null) => void;
  /**
   * Proposal preview: drawn on top of the live graph (ghosts, changed and removed items). Never written
   * to the doc. `commands` are the proposal's commands; `label` is shown in the preview badge.
   */
  preview?: { proposalId: string; commands: Command[]; label?: string } | null;
  /** Operators locked by an agent proposal or turn, keyed by operator id. */
  locks?: Record<string, { holderLabel: string }>;
  /** Draft and active annotations; resolved ones are not drawn. */
  annotations?: Annotation[];
  /** "Open in chat" on an annotation. */
  onOpenAnnotationMessage?: (annotation: Annotation) => void;
  /** Resolve button on an annotation. */
  onResolveAnnotation?: (id: string) => void;
  /** Run statistics per operator id (human run, or the last agent run). */
  runStats?: RunStats | null;
  /** A run is in progress: link labels and edges animate, "Run up to here" is disabled. */
  runInFlight?: boolean;
  /** "Run up to here" from an operator's node toolbar. */
  onRunToOperator?: (operatorId: string) => void;
}

interface DragMove {
  id: string;
  position: Point;
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

function CanvasInner({
  doc,
  origin,
  readOnly = false,
  typeLabels,
  selection,
  onSelectionChange,
  remoteSelections = NO_REMOTE_SELECTIONS,
  remoteCursors = NO_CURSORS,
  onCursorMove,
  onDropOperator,
  highlighted,
  pins,
  onOpenPin,
  commentMode = false,
  onComment,
  preview = null,
  locks = NO_LOCKS,
  annotations,
  onOpenAnnotationMessage,
  onResolveAnnotation,
  runStats = null,
  runInFlight = false,
  onRunToOperator,
}: WorkflowCanvasProps) {
  const graph = useWorkflowGraph(doc);
  const lockedIds = useMemo(() => new Set(Object.keys(locks)), [locks]);
  // useUndo skips undo/redo steps that would change a locked operator (they stay on the stack).
  const { undo, redo } = useUndo(doc, origin, lockedIds);
  const { screenToFlowPosition } = useReactFlow();
  const previewCommands = preview?.commands ?? null;
  const annotationsByOp = useMemo(() => annotationsByOperator(annotations), [annotations]);
  const plan = useMemo<PreviewPlan | null>(
    () => (previewCommands ? buildPreview(graphToContent(graph), previewCommands) : null),
    [graph, previewCommands],
  );

  // Positions while a node is being dragged (wins over the doc until the drag ends).
  const [dragPositions, setDragPositions] = useState<Record<string, Point>>({});
  // Node sizes reported by React Flow after measuring.
  const [measured, setMeasured] = useState<Record<string, { width: number; height: number }>>({});
  const [selectedEdges, setSelectedEdges] = useState<string[]>([]);

  const selectionRef = useRef(selection);
  const onSelectionChangeRef = useRef(onSelectionChange);
  useEffect(() => {
    selectionRef.current = selection;
    onSelectionChangeRef.current = onSelectionChange;
  }, [selection, onSelectionChange]);

  const selectedSet = useMemo(() => new Set(selection), [selection]);
  const highlightedSet = useMemo(() => new Set(highlighted ?? []), [highlighted]);

  const nodes = useMemo<OperatorFlowNode[]>(() => {
    const live = toFlowNodes(graph, { selected: selectedSet, remoteSelections, typeLabels }).map(n => ({
      ...n,
      data: {
        ...n.data,
        highlighted: highlightedSet.has(n.id),
        pin: pins?.[n.id],
        onOpenPin: onOpenPin ? () => onOpenPin(n.id) : undefined,
        lock: locks[n.id],
        annotations: annotationsByOp[n.id],
        onOpenAnnotationMessage,
        onResolveAnnotation,
        preview: plan?.operators[n.id],
        run: runStats?.[n.id] ? toRunBadge(runStats[n.id]) : undefined,
        runInFlight,
        onRunToOperator: onRunToOperator ? () => onRunToOperator(n.id) : undefined,
      },
      position: dragPositions[n.id] ?? n.position,
      measured: measured[n.id],
      draggable: !readOnly && !commentMode,
    }));
    if (!plan || plan.ghostOperators.length === 0) return live;
    // Ghosts: operators the proposal adds. They are display-only.
    const ghosts = toFlowNodes(
      { operators: plan.ghostOperators, links: [], positions: plan.content.operatorPositions },
      { selected: NO_SELECTED, remoteSelections: NO_REMOTE_SELECTIONS, typeLabels },
    ).map(n => ({
      ...n,
      selected: false,
      selectable: false,
      draggable: false,
      connectable: false,
      deletable: false,
      data: { ...n.data, ghost: true, preview: plan.operators[n.id] },
    }));
    return [...live, ...ghosts];
  }, [
    graph,
    selectedSet,
    remoteSelections,
    typeLabels,
    dragPositions,
    measured,
    readOnly,
    highlightedSet,
    pins,
    onOpenPin,
    commentMode,
    locks,
    annotationsByOp,
    onOpenAnnotationMessage,
    onResolveAnnotation,
    plan,
    runStats,
    runInFlight,
    onRunToOperator,
  ]);

  const edges = useMemo<Edge[]>(() => {
    const live = toFlowEdges(graph)
      .filter(e => !plan?.links[e.id])
      .map(e => ({
        ...e,
        selected: selectedEdges.includes(e.id),
        // Link label and dashes: see runEdgeProps.
        ...runEdgeProps(runStats?.[e.source], runInFlight),
      }));
    if (!plan) return live;
    const removed = graph.links
      .filter(l => plan.links[l.linkID]?.kind === "removed")
      .map(l => toPreviewEdge(l, plan.links[l.linkID]));
    const added = plan.ghostLinks.map(l => toPreviewEdge(l, plan.links[l.linkID]));
    return [...live, ...removed, ...added];
  }, [graph, selectedEdges, plan, runStats, runInFlight]);

  const onNodesChange = useCallback<OnNodesChange<OperatorFlowNode>>((changes: NodeChangeset<OperatorFlowNode>) => {
    const list = changes.toArray();

    const sizes: Record<string, { width: number; height: number }> = {};
    for (const c of list) {
      if (c.type === "dimensions" && c.dimensions) sizes[c.id] = c.dimensions;
    }
    if (Object.keys(sizes).length > 0) setMeasured(prev => ({ ...prev, ...sizes }));

    // Only user selection changes reach the parent; the parent's selection drives `selected` back.
    const selectChanges = list.filter(c => c.type === "select");
    if (selectChanges.length > 0) {
      const next = new Set(selectionRef.current);
      for (const c of selectChanges) {
        if (c.type === "select") {
          if (c.selected) next.add(c.id);
          else next.delete(c.id);
        }
      }
      selectionRef.current = [...next];
      onSelectionChangeRef.current([...next]);
    }
  }, []);

  const onEdgesChange = useCallback<OnEdgesChange>((changes: EdgeChangeset) => {
    const selectChanges = changes.toArray().filter(c => c.type === "select");
    if (selectChanges.length === 0) return;
    setSelectedEdges(prev => {
      const next = new Set(prev);
      for (const c of selectChanges) {
        if (c.type === "select") {
          if (c.selected) next.add(c.id);
          else next.delete(c.id);
        }
      }
      return [...next];
    });
  }, []);

  /* ---- dragging: live positions locally, throttled writes to the doc, final write on stop ---- */
  const writeDrag = useMemo(
    () =>
      throttle((moves: DragMove[]) => {
        doc.transact(() => {
          for (const mv of moves) moveElement(doc, mv.id, mv.position, origin);
        }, origin);
      }, DRAG_WRITE_MS),
    [doc, origin],
  );
  useEffect(() => () => writeDrag.cancel(), [writeDrag]);

  const onNodeDrag = useCallback<OnNodeDrag<OperatorFlowNode>>(
    (_event, _node, dragged) => {
      const moves = dragged.map(n => ({ id: n.id, position: { x: n.position.x, y: n.position.y } }));
      setDragPositions(prev => {
        const next = { ...prev };
        for (const mv of moves) next[mv.id] = mv.position;
        return next;
      });
      writeDrag.call(moves);
    },
    [writeDrag],
  );

  const onNodeDragStop = useCallback<OnNodeDrag<OperatorFlowNode>>(
    (_event, _node, dragged) => {
      writeDrag.cancel();
      const moves = dragged.map(n => ({ id: n.id, position: { x: n.position.x, y: n.position.y } }));
      doc.transact(() => {
        for (const mv of moves) moveElement(doc, mv.id, mv.position, origin);
      }, origin);
      setDragPositions(prev => {
        const next = { ...prev };
        for (const mv of moves) delete next[mv.id];
        return next;
      });
    },
    [doc, origin, writeDrag],
  );

  /* ---- connecting ---- */
  const onConnect = useCallback<OnConnect>(
    c => {
      if (readOnly || !c.sourceHandle || !c.targetHandle) return;
      if (linkLockedBy(lockedIds, { source: c.source, target: c.target })) return;
      const check = canConnect(graph, {
        source: c.source,
        sourceHandle: c.sourceHandle,
        target: c.target,
        targetHandle: c.targetHandle,
      });
      if (!check.ok) return;
      addLink(
        doc,
        newLink(
          crypto.randomUUID(),
          { operatorID: c.source, portID: c.sourceHandle },
          { operatorID: c.target, portID: c.targetHandle },
        ),
        origin,
      );
    },
    [doc, origin, graph, readOnly, lockedIds],
  );

  const isValidConnection = useCallback(
    (c: { source: string; sourceHandle?: string | null; target: string; targetHandle?: string | null }) =>
      !linkLockedBy(lockedIds, c) &&
      canConnect(graph, {
        source: c.source,
        sourceHandle: c.sourceHandle,
        target: c.target,
        targetHandle: c.targetHandle,
      }).ok,
    [graph, lockedIds],
  );

  /* ---- keyboard: undo / redo / delete ---- */
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (mod && key === "z" && !readOnly) {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (mod && key === "y" && !readOnly) {
        e.preventDefault();
        redo();
        return;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && !readOnly) {
        const operatorIds = selectionRef.current.filter(id => graph.operators.some(o => o.operatorID === id));
        const linkIds = selectedEdges.filter(id => graph.links.some(l => l.linkID === id));
        if (operatorIds.length === 0 && linkIds.length === 0) return;
        e.preventDefault();
        // Locked operators and links with a locked end are kept (see deleteSelection).
        const done = deleteSelection(doc, operatorIds, linkIds, origin, lockedIds);
        if (done.operatorIds.length + done.linkIds.length === 0) return;
        setSelectedEdges([]);
        onSelectionChangeRef.current([]);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [doc, origin, graph, selectedEdges, readOnly, undo, redo, lockedIds]);

  /* ---- pointer position for collaborators ---- */
  const cursor = useMemo(() => throttle((p: Point) => onCursorMove?.(p), CURSOR_MS), [onCursorMove]);
  useEffect(() => () => cursor.cancel(), [cursor]);

  const onWrapperMouseMove = (e: ReactMouseEvent) => {
    if (!onCursorMove) return;
    cursor.call(screenToFlowPosition({ x: e.clientX, y: e.clientY }));
  };
  const onWrapperMouseLeave = () => {
    if (!onCursorMove) return;
    cursor.cancel();
    onCursorMove(null);
  };

  /* ---- drop from the operator catalog ---- */
  const onDragOver = (e: DragEvent) => {
    if (readOnly || !onDropOperator) return;
    if (Array.from(e.dataTransfer.types).includes(OPERATOR_DRAG_TYPE)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    }
  };
  const onDrop = (e: DragEvent) => {
    if (readOnly || !onDropOperator) return;
    const operatorType = e.dataTransfer.getData(OPERATOR_DRAG_TYPE);
    if (!operatorType) return;
    e.preventDefault();
    onDropOperator(operatorType, screenToFlowPosition({ x: e.clientX, y: e.clientY }));
  };

  return (
    <div
      className="relative h-full w-full"
      data-proposal-id={preview?.proposalId}
      onMouseMove={onWrapperMouseMove}
      onMouseLeave={onWrapperMouseLeave}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      <ReactFlow<OperatorFlowNode, Edge>
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeDrag={onNodeDrag}
        onNodeDragStop={onNodeDragStop}
        onConnect={onConnect}
        isValidConnection={isValidConnection}
        deleteKeyCode={null}
        nodesDraggable={!readOnly && !commentMode}
        onNodeClick={commentMode ? (_e, node) => onComment?.(node.id) : undefined}
        onPaneClick={commentMode ? () => onComment?.(null) : undefined}
        nodesConnectable={!readOnly}
        elementsSelectable
        fitView
        fitViewOptions={{ maxZoom: MAX_ZOOM }}
        maxZoom={MAX_ZOOM}
        proOptions={{ hideAttribution: true }}
      >
        <Background variant={BackgroundVariant.Dots} gap={16} size={1} color="var(--color-dot)" />
        <Controls />
        <ViewportPortal>
          {remoteCursors.map(c => (
            <div
              key={c.id}
              className="pointer-events-none absolute top-0 left-0 flex items-start"
              style={{ transform: `translate(${c.x}px, ${c.y}px)` }}
            >
              <MousePointer2 width={16} height={16} aria-hidden="true" style={{ color: c.color, fill: c.color }} />
              <span
                className="mt-3 -ml-1 rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap text-white"
                style={{ background: c.color }}
              >
                {c.name}
              </span>
            </div>
          ))}
        </ViewportPortal>
      </ReactFlow>
      {plan ? (
        <div
          role="status"
          className="pointer-events-none absolute top-3 left-1/2 z-10 -translate-x-1/2 rounded-full border border-agent bg-surface px-3 py-1 text-[12px] font-medium whitespace-nowrap text-agent shadow-sm"
        >
          {preview?.label ? `Preview · ${preview.label}` : "Preview"}
        </div>
      ) : null}
    </div>
  );
}

/** Workflow canvas bound to a Y.Doc. Owns its own React Flow provider. */
export function WorkflowCanvas(props: WorkflowCanvasProps) {
  return (
    <ReactFlowProvider>
      <CanvasInner {...props} />
    </ReactFlowProvider>
  );
}

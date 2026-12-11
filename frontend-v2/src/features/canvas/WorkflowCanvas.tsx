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
import { addLink, moveElement, newLink, type Annotation, type OperatorLink, type Point } from "@texera-v2/protocol";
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
import {
  buildSuggestions,
  graphToContent,
  toPreviewEdge,
  type CanvasSuggestion,
  type SuggestionPlan,
} from "./preview-mapping";
import { runEdgeProps, toRunBadge, type RunStats } from "./run-stats";
import { AgentBadge } from "./AgentBadge";
import type { OperatorCategory } from "./operator-category";
import { useAgentTour, useSuggestionBaseline, useSuggestionMotion } from "./use-suggestion-motion";
import { useFollowAgent } from "./use-follow-agent";
import { deleteSelection, linkLockedBy } from "./graph-edits";

/** z-index of suggested operators (ghosts, modified, removed): above the rest, so their reasoning stays readable. */
const SUGGESTION_Z = 5;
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
const NO_SUGGESTIONS: CanvasSuggestion[] = [];
const FOCUS_DIM_OPACITY = 0.25;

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
  /** operatorType → colour family (see operator-category.ts). */
  typeCategories?: Record<string, OperatorCategory>;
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
   * Pending proposals and live drafts, drawn on top of the live graph (ghosts, inline diffs, removed items).
   * Never written to the doc. Each is applied to the live graph on its own.
   * undefined means not loaded yet: nothing is drawn and the agent tour takes no baseline.
   */
  suggestions?: CanvasSuggestion[];
  /** Draw no suggestions (locks and annotations are still drawn). */
  hideSuggestions?: boolean;
  /** Focus mode: fit the view to this suggestion's items and dim the rest. */
  focusSuggestionId?: string | null;
  /** Esc, or a click on the empty pane, while focused. */
  onExitFocus?: () => void;
  /** Click on a ghost operator or edge, or on an inline diff. */
  onOpenSuggestion?: (suggestionId: string) => void;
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
  /**
   * Camera follows the agent badge (the item the newest live draft last touched) when that item is outside the
   * view. Paused for a few seconds after the user pans, zooms or drags. Off by default.
   */
  followAgent?: boolean;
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
  typeCategories,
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
  suggestions,
  hideSuggestions = false,
  focusSuggestionId = null,
  onExitFocus,
  onOpenSuggestion,
  locks = NO_LOCKS,
  annotations,
  onOpenAnnotationMessage,
  onResolveAnnotation,
  runStats = null,
  runInFlight = false,
  onRunToOperator,
  followAgent = false,
}: WorkflowCanvasProps) {
  const graph = useWorkflowGraph(doc);
  const lockedIds = useMemo(() => new Set(Object.keys(locks)), [locks]);
  // useUndo skips undo/redo steps that would change a locked operator (they stay on the stack).
  const { undo, redo } = useUndo(doc, origin, lockedIds);
  const { screenToFlowPosition, fitView } = useReactFlow();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const annotationsByOp = useMemo(() => annotationsByOperator(annotations), [annotations]);
  const plan = useMemo<SuggestionPlan | null>(
    () => (hideSuggestions ? null : buildSuggestions(graphToContent(graph), suggestions ?? NO_SUGGESTIONS)),
    [graph, suggestions, hideSuggestions],
  );

  // Focus mode applies only while the focused suggestion is drawn.
  const focusTouched = focusSuggestionId && plan ? plan.touched[focusSuggestionId] : undefined;
  const focusing = focusTouched !== undefined;
  const focusOpIds = useMemo(() => new Set(focusTouched?.operatorIds ?? []), [focusTouched]);
  const focusLinkIds = useMemo(() => new Set(focusTouched?.linkIds ?? []), [focusTouched]);
  const focusOpIdsRef = useRef<string[]>([]);
  useEffect(() => {
    focusOpIdsRef.current = focusTouched ? [...focusTouched.operatorIds] : [];
  }, [focusTouched]);
  useEffect(() => {
    if (!focusSuggestionId) return;
    const ids = focusOpIdsRef.current;
    if (ids.length === 0) return;
    void fitView({ nodes: ids.map(id => ({ id })), duration: 300, padding: 0.3, maxZoom: MAX_ZOOM });
  }, [focusSuggestionId, fitView]);
  useEffect(() => {
    if (!focusing || !onExitFocus) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onExitFocus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focusing, onExitFocus]);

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

  // Ids of the live doc: a ghost whose id appears here has materialized (see use-suggestion-motion.ts).
  const liveOpIds = useMemo(() => new Set(graph.operators.map(o => o.operatorID)), [graph]);
  const liveLinkIds = useMemo(() => new Set(graph.links.map(l => l.linkID)), [graph]);
  // Suggestions pending when they first loaded: no motion, no tour (see useSuggestionBaseline).
  const baselineIds = useSuggestionBaseline(suggestions);
  const motion = useSuggestionMotion(plan, liveOpIds, liveLinkIds, baselineIds);

  // Flow position of one operator: being dragged, a ghost, or live. Looked up per id, only for the badge's stop.
  const positionOf = useCallback(
    (id: string): Point | undefined =>
      dragPositions[id] ??
      plan?.ghostOperators.find(g => g.operator.operatorID === id)?.position ??
      graph.positions[id],
    [dragPositions, plan, graph],
  );
  // undefined = suggestions not loaded yet (or hidden): the tour takes no baseline and shows nothing.
  const badge = useAgentTour(hideSuggestions ? undefined : suggestions, positionOf);
  const showBadge = !hideSuggestions && badge.visible && badge.target !== null;
  const { onUserMove } = useFollowAgent({
    enabled: followAgent && showBadge,
    target: showBadge ? badge.target : null,
    containerRef: wrapperRef,
  });

  const selectedSet = useMemo(() => new Set(selection), [selection]);
  const highlightedSet = useMemo(() => new Set(highlighted ?? []), [highlighted]);

  const nodes = useMemo<OperatorFlowNode[]>(() => {
    const live = toFlowNodes(graph, {
      selected: selectedSet,
      remoteSelections,
      typeLabels,
      categories: typeCategories,
    }).map(n => {
      const item = plan?.operators[n.id];
      return {
        ...n,
        data: {
          ...n.data,
          motion: motion.nodes[n.id],
          highlighted: highlightedSet.has(n.id),
          pin: pins?.[n.id],
          onOpenPin: onOpenPin ? () => onOpenPin(n.id) : undefined,
          lock: locks[n.id],
          annotations: annotationsByOp[n.id],
          onOpenAnnotationMessage,
          onResolveAnnotation,
          suggestion: item,
          onOpenSuggestion: item && onOpenSuggestion ? () => onOpenSuggestion(item.suggestionId) : undefined,
          dimmed: focusing && !focusOpIds.has(n.id),
          run: runStats?.[n.id] ? toRunBadge(runStats[n.id]) : undefined,
          runInFlight,
          onRunToOperator: onRunToOperator ? () => onRunToOperator(n.id) : undefined,
        },
        position: dragPositions[n.id] ?? n.position,
        measured: measured[n.id],
        // Suggested items sit above the others so their always-visible reasoning isn't covered by a neighbour.
        zIndex: item ? SUGGESTION_Z : undefined,
        draggable: !readOnly && !commentMode,
      };
    });
    // Leaving ghosts: vanished ghosts drawn non-interactive for a moment (see use-suggestion-motion.ts).
    const leaving = motion.leavingGhosts.map(g => {
      const [n] = toFlowNodes(
        { operators: [g.operator], links: [], positions: { [g.operator.operatorID]: g.position } },
        { selected: NO_SELECTED, remoteSelections: NO_REMOTE_SELECTIONS, typeLabels, categories: typeCategories },
      );
      return {
        ...n,
        measured: measured[n.id],
        selected: false,
        selectable: false,
        draggable: false,
        connectable: false,
        deletable: false,
        className: "tx-leaving",
        data: { ...n.data, ghost: true, suggestion: g.item, dimmed: false, motion: "leave" as const },
      };
    });
    if (!plan || plan.ghostOperators.length === 0) return [...live, ...leaving];
    // Ghosts: operators a suggestion adds. Display-only; a click opens the suggestion.
    const ghosts = toFlowNodes(
      {
        operators: plan.ghostOperators.map(g => g.operator),
        links: [],
        positions: Object.fromEntries(plan.ghostOperators.map(g => [g.operator.operatorID, g.position])),
      },
      { selected: NO_SELECTED, remoteSelections: NO_REMOTE_SELECTIONS, typeLabels, categories: typeCategories },
    ).map(n => {
      const item = plan.operators[n.id];
      return {
        ...n,
        // Controlled React Flow keeps a node hidden (and out of fitView) until its measured size is passed back.
        measured: measured[n.id],
        zIndex: SUGGESTION_Z,
        selected: false,
        selectable: false,
        draggable: false,
        connectable: false,
        deletable: false,
        data: {
          ...n.data,
          ghost: true,
          motion: motion.nodes[n.id],
          suggestion: item,
          onOpenSuggestion: item && onOpenSuggestion ? () => onOpenSuggestion(item.suggestionId) : undefined,
          dimmed: focusing && !focusOpIds.has(n.id),
        },
      };
    });
    return [...live, ...ghosts, ...leaving];
  }, [
    graph,
    selectedSet,
    remoteSelections,
    typeLabels,
    typeCategories,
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
    motion,
    focusing,
    focusOpIds,
    onOpenSuggestion,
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
        style: focusing && !focusLinkIds.has(e.id) ? { opacity: FOCUS_DIM_OPACITY } : undefined,
      }));
    // Leaving ghost links: drawn non-interactive until they fade out.
    const leaving: Edge[] = motion.leavingLinks.map(({ link, item }) => ({
      ...toPreviewEdge(link, item, { dimmed: false, motion: "leave" }),
      className: "tx-leaving",
    }));
    if (!plan) return [...live, ...leaving];
    const edgeFor = (link: OperatorLink) =>
      toPreviewEdge(link, plan.links[link.linkID], {
        dimmed: focusing && !focusLinkIds.has(link.linkID),
        onOpen: onOpenSuggestion ? () => onOpenSuggestion(plan.links[link.linkID].suggestionId) : undefined,
        motion: motion.edges[link.linkID],
        endpointRationales: [
          ...(plan.operators[link.source.operatorID]?.rationales ?? []),
          ...(plan.operators[link.target.operatorID]?.rationales ?? []),
        ],
      });
    const removed = graph.links.filter(l => plan.links[l.linkID]?.kind === "removed").map(edgeFor);
    const added = plan.ghostLinks.map(edgeFor);
    return [...live, ...removed, ...added, ...leaving];
  }, [graph, selectedEdges, plan, motion, runStats, runInFlight, focusing, focusLinkIds, onOpenSuggestion]);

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
      ref={wrapperRef}
      className="relative h-full w-full"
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
        onMoveStart={onUserMove}
        onMoveEnd={onUserMove}
        onNodeDrag={onNodeDrag}
        onNodeDragStop={onNodeDragStop}
        onConnect={onConnect}
        isValidConnection={isValidConnection}
        deleteKeyCode={null}
        nodesDraggable={!readOnly && !commentMode}
        onNodeClick={commentMode ? (_e, node) => onComment?.(node.id) : undefined}
        onPaneClick={commentMode ? () => onComment?.(null) : focusing ? () => onExitFocus?.() : undefined}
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
          {showBadge && badge.target ? (
            <AgentBadge x={badge.target.x} y={badge.target.y} fading={badge.fading} />
          ) : null}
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

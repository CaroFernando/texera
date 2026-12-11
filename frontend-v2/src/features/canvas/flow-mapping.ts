import { MarkerType, type Edge, type Node } from "@xyflow/react";
import type { OperatorCategory } from "./operator-category";
import type { Annotation, OperatorLink, PortDescription } from "@texera-v2/protocol";
import type { WorkflowGraph } from "./use-workflow-graph";
import type { SuggestionItem } from "./preview-mapping";
import type { MotionKind } from "./suggestion-motion";
import type { RunBadge } from "./run-stats";

export const OPERATOR_NODE_TYPE = "operator";

export interface RemoteSelection {
  name: string;
  color: string;
}

export interface OperatorNodeData extends Record<string, unknown> {
  operatorType: string;
  displayName: string;
  typeLabel: string;
  /** Colour family from the operator's group; undefined → neutral. */
  category?: OperatorCategory;
  inputPorts: string[];
  outputPorts: string[];
  disabled: boolean;
  remoteSelections: RemoteSelection[];
  /** Hovered from the chat (operator chip). */
  highlighted?: boolean;
  /** Comment threads on this operator (Figma-style pin). */
  pin?: CommentPin;
  onOpenPin?: () => void;
  /** Suggestion overlay: an operator a suggestion adds (drawn as a ghost, not editable). */
  ghost?: boolean;
  /** Suggestion overlay for this operator: the newest suggestion that adds, changes or removes it. */
  suggestion?: SuggestionItem;
  /** Click on a ghost or on the inline diff: open the suggestion. */
  onOpenSuggestion?: () => void;
  /** Focus mode: this operator is outside the focused suggestion. */
  dimmed?: boolean;
  /** Suggestion motion: entering, leaving (a ghost that vanished) or materializing (ghost became real). */
  motion?: MotionKind;
  /** Lock held by an agent proposal or turn; the operator cannot be deleted or re-linked. */
  lock?: LockBadge;
  /** Draft and active annotations on this operator. */
  annotations?: Annotation[];
  onOpenAnnotationMessage?: (annotation: Annotation) => void;
  onResolveAnnotation?: (id: string) => void;
  /** Run statistics of the last run (human or agent); undefined when the operator has none. */
  run?: RunBadge;
  /** "Run up to here" from the node toolbar. */
  onRunToOperator?: () => void;
  /** A run is in progress; disables "Run up to here". */
  runInFlight?: boolean;
}

export interface LockBadge {
  holderLabel: string;
}

export interface CommentPin {
  count: number;
  name: string;
  color: string;
}

export type OperatorFlowNode = Node<OperatorNodeData, typeof OPERATOR_NODE_TYPE>;

export interface FlowNodeOptions {
  selected: Set<string>;
  remoteSelections: Record<string, RemoteSelection[]>;
  /** Display label for each operator type (defaults to the type id). */
  typeLabels?: Record<string, string>;
  categories?: Record<string, OperatorCategory>;
}

const portIds = (ports: PortDescription[]) => ports.map(p => p.portID);

export function toFlowNodes(graph: WorkflowGraph, opts: FlowNodeOptions): OperatorFlowNode[] {
  return graph.operators.map(op => ({
    id: op.operatorID,
    type: OPERATOR_NODE_TYPE,
    position: { ...(graph.positions[op.operatorID] ?? { x: 0, y: 0 }) },
    selected: opts.selected.has(op.operatorID),
    data: {
      operatorType: op.operatorType,
      displayName: op.customDisplayName || op.operatorType,
      typeLabel: opts.typeLabels?.[op.operatorType] ?? op.operatorType,
      category: opts.categories?.[op.operatorType],
      inputPorts: portIds(op.inputPorts),
      outputPorts: portIds(op.outputPorts),
      disabled: op.isDisabled === true,
      remoteSelections: opts.remoteSelections[op.operatorID] ?? [],
    },
  }));
}

export function toFlowEdges(graph: WorkflowGraph): Edge[] {
  return graph.links.map((link: OperatorLink) => ({
    id: link.linkID,
    source: link.source.operatorID,
    sourceHandle: link.source.portID,
    target: link.target.operatorID,
    targetHandle: link.target.portID,
    type: "smoothstep",
    markerEnd: { type: MarkerType.ArrowClosed },
  }));
}

export interface Connection {
  source: string;
  sourceHandle: string | null | undefined;
  target: string;
  targetHandle: string | null | undefined;
}

export type ConnectCheck = { ok: true } | { ok: false; reason: string };

/** Whether a new link from `c.source:c.sourceHandle` to `c.target:c.targetHandle` may be added to the graph. */
export function canConnect(graph: WorkflowGraph, c: Connection): ConnectCheck {
  if (c.source === c.target) return { ok: false, reason: "An operator cannot link to itself." };
  if (!c.sourceHandle || !c.targetHandle) return { ok: false, reason: "Both ends need a port." };

  const src = graph.operators.find(o => o.operatorID === c.source);
  const tgt = graph.operators.find(o => o.operatorID === c.target);
  if (!src?.outputPorts.some(p => p.portID === c.sourceHandle)) {
    return { ok: false, reason: "The source port does not exist." };
  }
  const targetPort = tgt?.inputPorts.find(p => p.portID === c.targetHandle);
  if (!targetPort) return { ok: false, reason: "The target port does not exist." };

  const duplicate = graph.links.some(
    l =>
      l.source.operatorID === c.source &&
      l.source.portID === c.sourceHandle &&
      l.target.operatorID === c.target &&
      l.target.portID === c.targetHandle,
  );
  if (duplicate) return { ok: false, reason: "These operators are already linked." };

  if (targetPort.disallowMultiInputs) {
    const occupied = graph.links.some(l => l.target.operatorID === c.target && l.target.portID === c.targetHandle);
    if (occupied) return { ok: false, reason: "This input port accepts only one link." };
  }
  return { ok: true };
}

/** Live (draft or active) annotations grouped by operator id. Resolved ones are hidden. */
export function annotationsByOperator(list: Annotation[] | undefined): Record<string, Annotation[]> {
  const out: Record<string, Annotation[]> = {};
  for (const a of list ?? []) {
    if (a.status === "resolved") continue;
    (out[a.operatorId] ??= []).push(a);
  }
  return out;
}

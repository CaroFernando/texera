/** Texera workflow graph types, mirrored from frontend/src/app/workspace/types/workflow-common.interface.ts. */

export interface Point {
  x: number;
  y: number;
}

export interface LogicalPort {
  operatorID: string;
  portID: string;
}

export interface PortDescription {
  portID: string;
  displayName?: string;
  disallowMultiInputs?: boolean;
  isDynamicPort?: boolean;
  partitionRequirement?: unknown;
  dependencies?: { id: number; internal: boolean }[];
}

export interface OperatorPredicate {
  operatorID: string;
  operatorType: string;
  operatorVersion: string;
  operatorProperties: Record<string, unknown>;
  inputPorts: PortDescription[];
  outputPorts: PortDescription[];
  dynamicInputPorts?: boolean;
  dynamicOutputPorts?: boolean;
  showAdvanced: boolean;
  isDisabled?: boolean;
  viewResult?: boolean;
  markedForReuse?: boolean;
  customDisplayName?: string;
}

export interface OperatorLink {
  linkID: string;
  source: LogicalPort;
  target: LogicalPort;
}

export interface Comment {
  content: string;
  creationTime: string;
  creatorName: string;
  creatorID: number;
}

export interface CommentBox {
  commentBoxID: string;
  comments: Comment[];
  commentBoxPosition: Point;
  anchoredOperatorID?: string;
}

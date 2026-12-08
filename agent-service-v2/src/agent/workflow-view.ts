import { yDocToWorkflow, type LogicalPort, type OperatorPredicate, type WorkflowContent } from "@texera-v2/protocol";
import type * as Y from "yjs";

/** Each operator property is shown at most this long in the outline. */
export const PROPERTY_CHARS = 200;

export function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

export function operatorName(op: OperatorPredicate): string {
  return op.customDisplayName?.trim() || op.operatorType;
}

function stringify(value: unknown): string {
  if (typeof value === "string") return value;
  return JSON.stringify(value) ?? String(value);
}

/** "key=value" pairs of the non-empty properties, each value clipped to PROPERTY_CHARS. */
export function summarizeProperties(props: Record<string, unknown>): string {
  return Object.entries(props)
    .filter(([, v]) => v !== undefined && v !== null && v !== "")
    .map(([k, v]) => `${k}=${clip(stringify(v), PROPERTY_CHARS)}`)
    .join(", ");
}

export const portRef = (port: LogicalPort) => `${port.operatorID}.${port.portID}`;

/** Compact text outline of a workflow for prompts and tools. */
/** `proposed` marks operators this turn's draft adds or changes (pending, not yet applied). */
export function renderWorkflowOutline(content: WorkflowContent, proposed?: Set<string>): string {
  const lines = [`Workflow: ${content.operators.length} operators, ${content.links.length} links`];
  if (content.operators.length === 0) lines.push("(no operators)");
  else {
    lines.push("Operators:");
    for (const op of content.operators) {
      const props = summarizeProperties(op.operatorProperties ?? {});
      lines.push(
        `- [${op.operatorID}] ${operatorName(op)} (type ${op.operatorType})${op.isDisabled ? " DISABLED" : ""}${proposed?.has(op.operatorID) ? " (proposed)" : ""}` +
          (props ? ` props: ${props}` : ""),
      );
    }
  }
  if (content.links.length > 0) {
    lines.push("Links:");
    for (const link of content.links) lines.push(`- ${portRef(link.source)} → ${portRef(link.target)}`);
  }
  return lines.join("\n");
}

/** operatorID → display name. */
export function operatorNames(content: WorkflowContent | null): Map<string, string> {
  const names = new Map<string, string>();
  for (const op of content?.operators ?? []) names.set(op.operatorID, operatorName(op));
  return names;
}

export interface WorkflowSource {
  /** The live collaboration doc of the workflow, when a room is loaded. */
  liveDoc(wid: number): Y.Doc | undefined;
  /** The persisted workflow content from Texera. */
  persisted(wid: number, token: string): Promise<WorkflowContent>;
}

/** Live room doc when loaded, else the persisted Texera content. */
export function createWorkflowReader(source: WorkflowSource): (wid: number, token: string) => Promise<WorkflowContent> {
  return async (wid, token) => {
    const doc = source.liveDoc(wid);
    if (doc) return yDocToWorkflow(doc);
    return source.persisted(wid, token);
  };
}

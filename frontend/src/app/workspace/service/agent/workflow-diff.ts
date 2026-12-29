/**
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

import { WorkflowContent } from "../../../common/type/workflow";
import { OperatorLink, OperatorPredicate } from "../../types/workflow-common.interface";

/**
 * A human-readable diff between two workflows, for reviewing an agent's edits. It is a
 * presentation aid, not a merge engine: operators are matched by id, links by their endpoints
 * (agent tools regenerate link ids when they rewire), and positions are ignored as layout noise.
 */

export interface OperatorRef {
  operatorID: string;
  operatorType: string;
  displayName: string;
}

export interface PropertyChange {
  /** Dotted path into the operator's properties, or `display name` / `type` for those operator fields. */
  path: string;
  before: unknown;
  after: unknown;
}

export interface ModifiedOperator extends OperatorRef {
  changes: PropertyChange[];
}

/** A link, named by the display names of the operators at its ends, with their ids for the canvas. */
export interface LinkRef {
  source: string;
  target: string;
  sourceID: string;
  targetID: string;
}

export interface WorkflowDiff {
  added: OperatorRef[];
  removed: OperatorRef[];
  modified: ModifiedOperator[];
  addedLinks: LinkRef[];
  removedLinks: LinkRef[];
}

export function isEmptyDiff(diff: WorkflowDiff): boolean {
  return (
    diff.added.length === 0 &&
    diff.removed.length === 0 &&
    diff.modified.length === 0 &&
    diff.addedLinks.length === 0 &&
    diff.removedLinks.length === 0
  );
}

/** Throws `Malformed workflow content` when either side is not shaped like a workflow. */
export function diffWorkflows(before: WorkflowContent, after: WorkflowContent): WorkflowDiff {
  const beforeOps = operatorsById(before);
  const afterOps = operatorsById(after);

  const added: OperatorRef[] = [];
  const modified: ModifiedOperator[] = [];
  for (const [id, op] of afterOps) {
    const previous = beforeOps.get(id);
    if (!previous) {
      added.push(ref(op));
      continue;
    }
    const changes = operatorChanges(previous, op);
    if (changes.length > 0) {
      modified.push({ ...ref(op), changes });
    }
  }
  const removed = [...beforeOps].filter(([id]) => !afterOps.has(id)).map(([, op]) => ref(op));

  const nameOf = (id: string) => displayName(afterOps.get(id) ?? beforeOps.get(id)) ?? id;
  const beforeLinks = linksByEndpoints(before);
  const afterLinks = linksByEndpoints(after);
  const linkRef = (link: OperatorLink): LinkRef => ({
    source: nameOf(link.source.operatorID),
    target: nameOf(link.target.operatorID),
    sourceID: link.source.operatorID,
    targetID: link.target.operatorID,
  });

  return {
    added,
    removed,
    modified,
    addedLinks: [...afterLinks].filter(([key]) => !beforeLinks.has(key)).map(([, link]) => linkRef(link)),
    removedLinks: [...beforeLinks].filter(([key]) => !afterLinks.has(key)).map(([, link]) => linkRef(link)),
  };
}

function operatorsById(content: WorkflowContent): Map<string, OperatorPredicate> {
  if (!content || typeof content !== "object" || !Array.isArray(content.operators)) {
    throw new Error("Malformed workflow content");
  }
  const byId = new Map<string, OperatorPredicate>();
  for (const op of content.operators) {
    if (!op || typeof op.operatorID !== "string") {
      throw new Error("Malformed workflow content");
    }
    byId.set(op.operatorID, op);
  }
  return byId;
}

function linksByEndpoints(content: WorkflowContent): Map<string, OperatorLink> {
  const byKey = new Map<string, OperatorLink>();
  for (const link of content.links ?? []) {
    const key = `${link.source.operatorID}:${link.source.portID}->${link.target.operatorID}:${link.target.portID}`;
    byKey.set(key, link);
  }
  return byKey;
}

function displayName(op: OperatorPredicate | undefined): string | undefined {
  return op ? op.customDisplayName || op.operatorType : undefined;
}

function ref(op: OperatorPredicate): OperatorRef {
  return { operatorID: op.operatorID, operatorType: op.operatorType, displayName: displayName(op)! };
}

function operatorChanges(before: OperatorPredicate, after: OperatorPredicate): PropertyChange[] {
  const changes: PropertyChange[] = [];
  if (before.operatorType !== after.operatorType) {
    changes.push({ path: "type", before: before.operatorType, after: after.operatorType });
  }
  if (before.customDisplayName !== after.customDisplayName) {
    changes.push({ path: "display name", before: before.customDisplayName, after: after.customDisplayName });
  }
  const beforeProps = flatten(before.operatorProperties ?? {});
  const afterProps = flatten(after.operatorProperties ?? {});
  for (const [path, value] of beforeProps) {
    if (!afterProps.has(path)) {
      changes.push({ path, before: value, after: undefined });
    } else if (!sameValue(value, afterProps.get(path))) {
      changes.push({ path, before: value, after: afterProps.get(path) });
    }
  }
  for (const [path, value] of afterProps) {
    if (!beforeProps.has(path)) {
      changes.push({ path, before: undefined, after: value });
    }
  }
  return changes;
}

/** Leaves of nested plain objects keyed by dotted path. Arrays are leaves: compared whole. */
function flatten(value: Readonly<Record<string, any>>, prefix = "", into = new Map<string, unknown>()) {
  for (const [key, child] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (child !== null && typeof child === "object" && !Array.isArray(child)) {
      flatten(child, path, into);
    } else {
      into.set(path, child);
    }
  }
  return into;
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

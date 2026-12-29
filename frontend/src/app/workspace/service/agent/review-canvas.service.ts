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

import { Injectable } from "@angular/core";
import * as joint from "jointjs";
import { BehaviorSubject, Observable } from "rxjs";
import { PendingReview } from "./agent-types";
import { WorkflowDiff } from "./workflow-diff";
import { WorkflowActionService } from "../workflow-graph/model/workflow-action.service";
import { WorkflowPersistService } from "../../../common/service/workflow-persist/workflow-persist.service";
import { JointUIService } from "../joint-ui/joint-ui.service";
import { Workflow } from "../../../common/type/workflow";

export interface ReviewCanvasState {
  /** The review shown on the canvas, or null when there is none. */
  review: PendingReview | null;
  diff: WorkflowDiff | null;
  /** True while the canvas shows the workflow from before the agent's edits. */
  viewingOriginal: boolean;
  /** True while a review-mode agent is editing the workflow, which locks the canvas before any review exists. */
  agentEditing: boolean;
}

/** Why an agent holds the canvas lock: a review-mode run in progress, or edits awaiting the user's decision. */
export type ReviewLockReason = "run" | "review";

const HIGHLIGHT_ID = "agent-review";
const GHOST_PREFIX = "agent-review-ghost";
const ADDED_COLOR = "#52c41a";
const MODIFIED_COLOR = "#faad14";
const REMOVED_COLOR = "#ff4d4f";

/**
 * Shows an agent's pending review on the workflow canvas: added operators outlined green, modified
 * ones amber with their property changes on hover, and removed operators and links as ghosts at
 * their old place. It can also swap the canvas to the workflow from before the edits, read-only and
 * unsaved, and back.
 *
 * Every decoration lives only in the JointJS view: outlines are mask highlighters (as co-editor
 * presence uses), tooltips are SVG titles, and ghosts are pointer-inert cells with ids the workflow
 * model does not know — ghost links connect no ports, so the canvas-to-workflow sync ignores them.
 */
@Injectable({
  providedIn: "root",
})
export class ReviewCanvasService {
  private stateSubject = new BehaviorSubject<ReviewCanvasState>({
    review: null,
    diff: null,
    viewingOriginal: false,
    agentEditing: false,
  });
  public readonly state$: Observable<ReviewCanvasState> = this.stateSubject.asObservable();

  private review: PendingReview | null = null;
  private diff: WorkflowDiff | null = null;
  /** Who put the shown review on the canvas; only they take it down. */
  private reviewOwner = "";
  /** Agents holding the canvas lock, and why. The canvas stays locked while any holder remains. */
  private lockHolders = new Map<string, ReviewLockReason>();
  private modificationEnabledBeforeLock = true;
  /** The agent's version of the workflow, kept while the canvas shows the original. */
  private workflowBeforeOriginal: Workflow | null = null;
  private persistEnabledBeforeOriginal = true;
  private decoratedOperatorIds: string[] = [];
  private ghostIds: string[] = [];

  constructor(
    private workflowActionService: WorkflowActionService,
    private workflowPersistService: WorkflowPersistService
  ) {}

  /** Show `review` on the canvas, replacing whatever review was shown. */
  public show(review: PendingReview, diff: WorkflowDiff | null, owner = ""): void {
    this.showChanges();
    this.review = review;
    this.diff = diff;
    this.reviewOwner = owner;
    this.decorate();
    this.emit();
  }

  /**
   * Take the review off the canvas, first putting the agent's version back if the original is shown.
   * Given an owner, only that owner's review is taken down.
   */
  public hide(owner?: string): void {
    if (owner !== undefined && this.review !== null && owner !== this.reviewOwner) {
      return;
    }
    this.showChanges();
    this.clearDecorations();
    this.review = null;
    this.diff = null;
    this.reviewOwner = "";
    this.emit();
  }

  /** Whether a review is on the canvas; given an owner, whether it is that owner's. */
  public isShowing(owner?: string): boolean {
    return this.review !== null && (owner === undefined || owner === this.reviewOwner);
  }

  /**
   * Hold (with a reason) or release (null) the canvas lock for `holder`. The canvas stays locked while
   * any holder remains, so one agent finishing cannot unlock it under another; the editing state from
   * before the first holder is restored once the last one releases.
   */
  public setLock(holder: string, reason: ReviewLockReason | null): void {
    if ((this.lockHolders.get(holder) ?? null) === reason) {
      return;
    }
    const wasLocked = this.lockHolders.size > 0;
    if (reason) {
      this.lockHolders.set(holder, reason);
    } else {
      this.lockHolders.delete(holder);
    }
    const isLocked = this.lockHolders.size > 0;
    if (!wasLocked && isLocked) {
      this.modificationEnabledBeforeLock = this.workflowActionService.checkWorkflowModificationEnabled();
      this.workflowActionService.disableWorkflowModification();
    } else if (wasLocked && !isLocked && this.modificationEnabledBeforeLock) {
      this.workflowActionService.enableWorkflowModification();
    }
    this.emit();
  }

  /** Re-apply the decorations, e.g. after the canvas was reloaded and its views were rebuilt. */
  public redecorate(): void {
    if (this.review && !this.workflowBeforeOriginal) {
      this.decorate();
    }
  }

  public toggleOriginal(): void {
    if (this.workflowBeforeOriginal) {
      this.showChanges();
    } else {
      this.showOriginal();
    }
  }

  /** Swap the canvas to the workflow from before the edits. Autosave is paused so it is never saved. */
  public showOriginal(): void {
    if (!this.review || this.workflowBeforeOriginal) {
      return;
    }
    this.workflowBeforeOriginal = this.workflowActionService.getWorkflow();
    this.persistEnabledBeforeOriginal = this.workflowPersistService.isWorkflowPersistEnabled();
    this.workflowPersistService.setWorkflowPersistFlag(false);
    this.clearDecorations();
    const original = { ...this.workflowBeforeOriginal, content: this.review.baseline };
    this.workflowActionService.reloadWorkflow(original, false, false);
    this.emit();
  }

  /** Swap the canvas back to the agent's version and its decorations. */
  public showChanges(): void {
    if (!this.workflowBeforeOriginal) {
      return;
    }
    const agentVersion = this.workflowBeforeOriginal;
    this.workflowBeforeOriginal = null;
    this.workflowActionService.reloadWorkflow(agentVersion, false, false);
    this.workflowPersistService.setWorkflowPersistFlag(this.persistEnabledBeforeOriginal);
    this.decorate();
    this.emit();
  }

  private emit(): void {
    this.stateSubject.next({
      review: this.review,
      diff: this.diff,
      viewingOriginal: this.workflowBeforeOriginal !== null,
      agentEditing: [...this.lockHolders.values()].includes("run"),
    });
  }

  private decorate(): void {
    this.clearDecorations();
    const diff = this.diff;
    if (!this.review || !diff) {
      return;
    }
    for (const op of diff.added) {
      this.outline(op.operatorID, ADDED_COLOR);
    }
    for (const op of diff.modified) {
      const view = this.outline(op.operatorID, MODIFIED_COLOR);
      if (view) {
        const count = op.changes.length;
        const lines = op.changes.map(c => `${c.path}: ${formatValue(c.before)} → ${formatValue(c.after)}`);
        const title = document.createElementNS("http://www.w3.org/2000/svg", "title");
        title.classList.add(HIGHLIGHT_ID);
        title.textContent = [`${op.displayName} · ${count} change${count === 1 ? "" : "s"}`, ...lines].join("\n");
        view.el.prepend(title);
      }
    }
    for (const op of diff.removed) {
      this.addGhostOperator(op.operatorID, op.displayName);
    }
    diff.removedLinks.forEach((link, index) => {
      const source = this.canvasCellId(link.sourceID);
      const target = this.canvasCellId(link.targetID);
      if (source && target) {
        this.addGhostLink(`${GHOST_PREFIX}-link-${index}`, source, target);
      }
    });
  }

  private clearDecorations(): void {
    for (const id of this.decoratedOperatorIds) {
      const view = this.findView(id);
      if (view) {
        joint.highlighters.mask.remove(view, HIGHLIGHT_ID);
        view.el.querySelectorAll(`title.${HIGHLIGHT_ID}`).forEach(title => title.remove());
      }
    }
    this.decoratedOperatorIds = [];
    const graph = this.workflowActionService.getJointGraph();
    for (const id of this.ghostIds) {
      graph.getCell(id)?.remove();
    }
    this.ghostIds = [];
  }

  private outline(operatorID: string, color: string): joint.dia.CellView | undefined {
    const view = this.findView(operatorID);
    if (!view) {
      return undefined;
    }
    joint.highlighters.mask.add(view, "rect.body", HIGHLIGHT_ID, {
      padding: 5,
      rx: 5,
      ry: 5,
      attrs: { stroke: color, "stroke-width": 3 },
    });
    this.decoratedOperatorIds.push(operatorID);
    return view;
  }

  private addGhostOperator(operatorID: string, displayName: string): void {
    const position = this.review?.baseline.operatorPositions?.[operatorID] ?? { x: 0, y: 0 };
    const ghost = new joint.shapes.standard.Rectangle({ id: `${GHOST_PREFIX}-${operatorID}` });
    ghost.resize(JointUIService.DEFAULT_OPERATOR_WIDTH, JointUIService.DEFAULT_OPERATOR_HEIGHT);
    ghost.position(position.x, position.y);
    ghost.attr({
      root: { "pointer-events": "none", opacity: 0.6 },
      body: { fill: "#fff1f0", stroke: REMOVED_COLOR, strokeWidth: 2, strokeDasharray: "6 4", rx: 8, ry: 8 },
      label: {
        text: `${displayName}\n(removed)`,
        fill: "#cf1322",
        fontSize: 12,
        textDecoration: "line-through",
        refY: "100%",
        textVerticalAnchor: "top",
        y: 6,
      },
    });
    this.workflowActionService.getJointGraph().addCell(ghost);
    this.ghostIds.push(String(ghost.id));
  }

  private addGhostLink(id: string, source: string, target: string): void {
    const ghost = new joint.shapes.standard.Link({ id, source: { id: source }, target: { id: target } });
    ghost.attr({
      root: { "pointer-events": "none" },
      line: { stroke: REMOVED_COLOR, strokeWidth: 2, strokeDasharray: "6 5" },
    });
    this.workflowActionService.getJointGraph().addCell(ghost);
    this.ghostIds.push(id);
  }

  /** Where a link end can attach now: the operator if it is still on the canvas, else its ghost. */
  private canvasCellId(operatorID: string): string | undefined {
    const graph = this.workflowActionService.getJointGraph();
    if (graph.getCell(operatorID)) {
      return operatorID;
    }
    const ghostId = `${GHOST_PREFIX}-${operatorID}`;
    return graph.getCell(ghostId) ? ghostId : undefined;
  }

  private findView(operatorID: string): joint.dia.CellView | undefined {
    const paper = this.workflowActionService.getJointGraphWrapper().getMainJointPaper();
    return paper ? paper.findViewByModel(operatorID) ?? undefined : undefined;
  }
}

function formatValue(value: unknown): string {
  if (value === undefined) return "(not set)";
  return typeof value === "string" && value !== "" ? value : JSON.stringify(value);
}

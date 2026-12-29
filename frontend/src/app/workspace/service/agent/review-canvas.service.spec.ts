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

import * as joint from "jointjs";
import { TestBed } from "@angular/core/testing";
import { ReviewCanvasService, ReviewCanvasState } from "./review-canvas.service";
import { PendingReview } from "./agent-types";
import { diffWorkflows } from "./workflow-diff";
import { WorkflowActionService } from "../workflow-graph/model/workflow-action.service";
import { WorkflowPersistService } from "../../../common/service/workflow-persist/workflow-persist.service";
import { Workflow, WorkflowContent } from "../../../common/type/workflow";

const SVG_NS = "http://www.w3.org/2000/svg";

const op = (id: string, type: string, props: Record<string, unknown> = {}, name?: string) => ({
  operatorID: id,
  operatorType: type,
  operatorVersion: "1",
  operatorProperties: props,
  inputPorts: [],
  outputPorts: [],
  showAdvanced: false,
  ...(name ? { customDisplayName: name } : {}),
});
const link = (id: string, from: string, to: string) => ({
  linkID: id,
  source: { operatorID: from, portID: "output-0" },
  target: { operatorID: to, portID: "input-0" },
});
const content = (operators: any[], links: any[] = [], positions: Record<string, { x: number; y: number }> = {}) =>
  ({ operators, links, operatorPositions: positions, commentBoxes: [], settings: {} }) as unknown as WorkflowContent;

/**
 * Before: scan(a.csv) → filter → bar.  After: scan(people.csv) → filter → aggregate.
 * So: op1 modified, op3 removed (with its link), op4 added (with its link).
 */
const baseline = content(
  [op("op1", "CSVFileScan", { fileName: "a.csv" }), op("op2", "Filter"), op("op3", "BarChart", {}, "Rows per city")],
  [link("l1", "op1", "op2"), link("l2", "op2", "op3")],
  { op1: { x: 0, y: 0 }, op2: { x: 200, y: 0 }, op3: { x: 400, y: 150 } }
);
const proposed = content(
  [op("op1", "CSVFileScan", { fileName: "people.csv" }), op("op2", "Filter"), op("op4", "Aggregate")],
  [link("l1", "op1", "op2"), link("l9", "op2", "op4")],
  { op1: { x: 0, y: 0 }, op2: { x: 200, y: 0 }, op4: { x: 400, y: 0 } }
);
const review: PendingReview = { baseline, proposed, messageIds: ["m1"] };
const diff = diffWorkflows(baseline, proposed);

describe("ReviewCanvasService", () => {
  let service: ReviewCanvasService;
  let graph: joint.dia.Graph;
  let views: Map<string, { el: SVGGElement; model: { id: string } }>;
  let canvasWorkflow: Workflow;
  let reloadWorkflow: ReturnType<typeof vi.fn>;
  let persistFlag: boolean;
  let persist: { setWorkflowPersistFlag: ReturnType<typeof vi.fn>; isWorkflowPersistEnabled: () => boolean };
  let maskAdd: ReturnType<typeof vi.spyOn>;
  let maskRemove: ReturnType<typeof vi.spyOn>;
  let states: ReviewCanvasState[];
  let modification: {
    enabled: boolean;
    checkWorkflowModificationEnabled: () => boolean;
    disableWorkflowModification: ReturnType<typeof vi.fn>;
    enableWorkflowModification: ReturnType<typeof vi.fn>;
  };

  /** Puts the proposed workflow's operators on the fake canvas, as the real editor would. */
  function renderCanvas(wf: WorkflowContent): void {
    graph.clear();
    views.clear();
    for (const o of wf.operators) {
      graph.addCell(new joint.shapes.standard.Rectangle({ id: o.operatorID }));
      const el = document.createElementNS(SVG_NS, "g") as SVGGElement;
      views.set(o.operatorID, { el, model: { id: o.operatorID } });
    }
  }

  const ghostIds = () =>
    graph
      .getCells()
      .map(c => String(c.id))
      .filter(id => id.startsWith("agent-review-ghost"));

  beforeEach(() => {
    graph = new joint.dia.Graph();
    views = new Map();
    renderCanvas(proposed);
    canvasWorkflow = { wid: 7, name: "wf", content: proposed } as unknown as Workflow;
    reloadWorkflow = vi.fn((wf: Workflow) => {
      canvasWorkflow = wf;
      renderCanvas(wf.content);
    });
    persistFlag = true;
    persist = {
      setWorkflowPersistFlag: vi.fn((flag: boolean) => (persistFlag = flag)),
      isWorkflowPersistEnabled: () => persistFlag,
    };
    const paper = { findViewByModel: (id: string) => views.get(String(id)) };
    modification = {
      enabled: true,
      checkWorkflowModificationEnabled: () => modification.enabled,
      disableWorkflowModification: vi.fn(() => (modification.enabled = false)),
      enableWorkflowModification: vi.fn(() => (modification.enabled = true)),
    };

    TestBed.configureTestingModule({
      providers: [
        ReviewCanvasService,
        {
          provide: WorkflowActionService,
          useValue: {
            getJointGraph: () => graph,
            getJointGraphWrapper: () => ({ getMainJointPaper: () => paper }),
            getWorkflow: () => canvasWorkflow,
            reloadWorkflow,
            checkWorkflowModificationEnabled: modification.checkWorkflowModificationEnabled,
            disableWorkflowModification: modification.disableWorkflowModification,
            enableWorkflowModification: modification.enableWorkflowModification,
          },
        },
        { provide: WorkflowPersistService, useValue: persist },
      ],
    });
    service = TestBed.inject(ReviewCanvasService);
    maskAdd = vi.spyOn(joint.highlighters.mask, "add").mockImplementation(() => ({}) as any);
    maskRemove = vi.spyOn(joint.highlighters.mask, "remove").mockImplementation(() => undefined as any);
    states = [];
    service.state$.subscribe(s => states.push(s));
  });

  afterEach(() => vi.restoreAllMocks());

  const outlined = (color: string) =>
    maskAdd.mock.calls.filter((c: any[]) => c[3].attrs.stroke === color).map((c: any[]) => c[0].model.id);

  describe("show", () => {
    it("outlines added operators green and modified ones amber", () => {
      service.show(review, diff);

      expect(outlined("#52c41a")).toEqual(["op4"]);
      expect(outlined("#faad14")).toEqual(["op1"]);
      expect(maskAdd.mock.calls.every((c: any[]) => c[1] === "rect.body")).toBe(true);
    });

    it("tells, on hover, what changed in a modified operator", () => {
      service.show(review, diff);

      const title = views.get("op1")!.el.querySelector("title")!;
      expect(title.textContent).toContain("1 change");
      expect(title.textContent).toContain("fileName: a.csv → people.csv");
      expect(views.get("op2")!.el.querySelector("title")).toBeNull();
    });

    it("draws a removed operator as a ghost at its old position, out of reach of the pointer", () => {
      service.show(review, diff);

      const ghost = graph.getCell("agent-review-ghost-op3") as joint.dia.Element;
      expect(ghost).toBeTruthy();
      expect(ghost.position()).toEqual({ x: 400, y: 150 });
      expect(ghost.attr("label/text")).toContain("Rows per city");
      expect(ghost.attr("root/pointer-events")).toBe("none");
    });

    it("draws a removed link as a ghost link from the surviving operator to the ghost", () => {
      service.show(review, diff);

      const ghostLinks = graph.getLinks().filter(l => String(l.id).startsWith("agent-review-ghost"));
      expect(ghostLinks.length).toBe(1);
      expect(ghostLinks[0].source().id).toBe("op2");
      expect(ghostLinks[0].target().id).toBe("agent-review-ghost-op3");
      // No ports: the canvas-to-workflow sync only adopts links that connect two ports.
      expect(ghostLinks[0].source().port).toBeUndefined();
      expect(ghostLinks[0].attr("root/pointer-events")).toBe("none");
    });

    it("connects a removed link between two removed operators ghost to ghost", () => {
      const lonely = content([op("x", "A"), op("y", "B")], [link("l", "x", "y")]);
      const emptied = content([]);
      renderCanvas(emptied);

      service.show({ baseline: lonely, proposed: emptied, messageIds: [] }, diffWorkflows(lonely, emptied));

      expect(ghostIds().sort()).toEqual(["agent-review-ghost-link-0", "agent-review-ghost-x", "agent-review-ghost-y"]);
    });

    it("replaces the previous decorations instead of stacking them", () => {
      service.show(review, diff);
      service.show(review, diff);

      expect(ghostIds().length).toBe(2);
      expect(views.get("op1")!.el.querySelectorAll("title").length).toBe(1);
      expect(maskRemove).toHaveBeenCalled();
    });

    it("shows nothing on the canvas when the review could not be diffed, but keeps the review", () => {
      service.show(review, null);

      expect(maskAdd).not.toHaveBeenCalled();
      expect(ghostIds()).toEqual([]);
      expect(states[states.length - 1]).toEqual({ review, diff: null, viewingOriginal: false, agentEditing: false });
    });

    it("tolerates a canvas that is not attached yet", () => {
      const workflowAction = TestBed.inject(WorkflowActionService) as any;
      workflowAction.getJointGraphWrapper = () => ({ getMainJointPaper: () => undefined });

      expect(() => service.show(review, diff)).not.toThrow();
    });
  });

  describe("hide", () => {
    it("removes every decoration and reports no review", () => {
      service.show(review, diff);

      service.hide();

      expect(ghostIds()).toEqual([]);
      expect(views.get("op1")!.el.querySelector("title")).toBeNull();
      expect(maskRemove).toHaveBeenCalledWith(views.get("op1"), "agent-review");
      expect(maskRemove).toHaveBeenCalledWith(views.get("op4"), "agent-review");
      expect(states[states.length - 1]).toEqual({
        review: null,
        diff: null,
        viewingOriginal: false,
        agentEditing: false,
      });
    });

    it("is safe to call when nothing is shown", () => {
      expect(() => service.hide()).not.toThrow();
      expect(reloadWorkflow).not.toHaveBeenCalled();
    });

    it("leaves another owner's review on the canvas", () => {
      service.show(review, diff, "agent-1");

      service.hide("agent-2");
      expect(service.isShowing("agent-1")).toBe(true);

      service.hide("agent-1");
      expect(service.isShowing()).toBe(false);
    });
  });

  describe("lock", () => {
    it("locks the canvas for the first holder and unlocks it after the last one releases", () => {
      service.setLock("agent-1", "review");
      service.setLock("agent-2", "run");
      expect(modification.disableWorkflowModification).toHaveBeenCalledTimes(1);

      service.setLock("agent-1", null);
      expect(modification.enabled).toBe(false);

      service.setLock("agent-2", null);
      expect(modification.enableWorkflowModification).toHaveBeenCalledTimes(1);
      expect(modification.enabled).toBe(true);
    });

    it("does not stack locks when a holder changes its reason", () => {
      service.setLock("agent-1", "run");
      service.setLock("agent-1", "review");
      service.setLock("agent-1", "review");

      expect(modification.disableWorkflowModification).toHaveBeenCalledTimes(1);
    });

    it("leaves a workflow that was already read-only locked after the last release", () => {
      modification.enabled = false;

      service.setLock("agent-1", "review");
      service.setLock("agent-1", null);

      expect(modification.enableWorkflowModification).not.toHaveBeenCalled();
      expect(modification.enabled).toBe(false);
    });

    it("ignores the release of a holder that holds nothing", () => {
      service.setLock("agent-1", null);

      expect(modification.disableWorkflowModification).not.toHaveBeenCalled();
      expect(modification.enableWorkflowModification).not.toHaveBeenCalled();
    });

    it("reports an agent editing only while a run holds the lock", () => {
      service.setLock("agent-1", "review");
      expect(states[states.length - 1].agentEditing).toBe(false);

      service.setLock("agent-2", "run");
      expect(states[states.length - 1].agentEditing).toBe(true);

      service.setLock("agent-2", null);
      expect(states[states.length - 1].agentEditing).toBe(false);
    });
  });

  describe("showing the original", () => {
    it("puts the pre-edit workflow on the canvas, undecorated, without saving it", () => {
      service.show(review, diff);

      service.showOriginal();

      expect(reloadWorkflow).toHaveBeenCalledTimes(1);
      expect(reloadWorkflow.mock.calls[0][0]).toEqual({ wid: 7, name: "wf", content: baseline });
      expect(persist.setWorkflowPersistFlag).toHaveBeenLastCalledWith(false);
      expect(ghostIds()).toEqual([]);
      expect(states[states.length - 1].viewingOriginal).toBe(true);
    });

    it("returns to the agent's version and its decorations, restoring saving", () => {
      service.show(review, diff);
      service.showOriginal();
      maskAdd.mockClear();

      service.showChanges();

      expect(reloadWorkflow).toHaveBeenLastCalledWith({ wid: 7, name: "wf", content: proposed }, false, false);
      expect(persistFlag).toBe(true);
      expect(outlined("#52c41a")).toEqual(["op4"]);
      expect(states[states.length - 1].viewingOriginal).toBe(false);
    });

    it("leaves saving off afterwards if it was off before", () => {
      persistFlag = false;
      service.show(review, diff);
      service.showOriginal();

      service.showChanges();

      expect(persistFlag).toBe(false);
    });

    it("toggleOriginal flips between the two views", () => {
      service.show(review, diff);

      service.toggleOriginal();
      expect(states[states.length - 1].viewingOriginal).toBe(true);
      service.toggleOriginal();
      expect(states[states.length - 1].viewingOriginal).toBe(false);
    });

    it("does nothing without a review, and does not reload twice", () => {
      service.showOriginal();
      expect(reloadWorkflow).not.toHaveBeenCalled();

      service.show(review, diff);
      service.showOriginal();
      service.showOriginal();
      expect(reloadWorkflow).toHaveBeenCalledTimes(1);

      service.showChanges();
      service.showChanges();
      expect(reloadWorkflow).toHaveBeenCalledTimes(2);
    });

    it("comes back to the agent's version before the review goes away", () => {
      service.show(review, diff);
      service.showOriginal();

      service.hide();

      expect(canvasWorkflow.content).toBe(proposed);
      expect(persistFlag).toBe(true);
    });

    it("comes back to the agent's version before a new review is shown", () => {
      service.show(review, diff);
      service.showOriginal();

      service.show({ ...review, messageIds: ["m1", "m2"] }, diff);

      expect(canvasWorkflow.content).toBe(proposed);
      expect(states[states.length - 1].viewingOriginal).toBe(false);
    });
  });
});

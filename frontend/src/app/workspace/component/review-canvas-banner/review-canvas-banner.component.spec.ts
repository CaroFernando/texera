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

import { ComponentFixture, TestBed } from "@angular/core/testing";
import { BehaviorSubject } from "rxjs";
import { ReviewCanvasBannerComponent } from "./review-canvas-banner.component";
import { ReviewCanvasService, ReviewCanvasState } from "../../service/agent/review-canvas.service";
import { PendingReview } from "../../service/agent/agent-types";
import { WorkflowDiff } from "../../service/agent/workflow-diff";

const review = { baseline: {}, proposed: {}, messageIds: ["m1"] } as unknown as PendingReview;
const diff: WorkflowDiff = {
  added: [{ operatorID: "op4", operatorType: "Aggregate", displayName: "Aggregate" }],
  removed: [],
  modified: [],
  addedLinks: [],
  removedLinks: [],
};

describe("ReviewCanvasBannerComponent", () => {
  let fixture: ComponentFixture<ReviewCanvasBannerComponent>;
  let state: BehaviorSubject<ReviewCanvasState>;
  let canvas: { state$: BehaviorSubject<ReviewCanvasState>; showOriginal: any; showChanges: any };

  const banner = (): HTMLElement | null => fixture.nativeElement.querySelector(".review-canvas-banner");
  const legend = (): HTMLElement | null => fixture.nativeElement.querySelector(".review-canvas-legend");

  beforeEach(async () => {
    state = new BehaviorSubject<ReviewCanvasState>({
      review: null,
      diff: null,
      viewingOriginal: false,
      agentEditing: false,
    });
    canvas = { state$: state, showOriginal: vi.fn(), showChanges: vi.fn() };
    await TestBed.configureTestingModule({
      imports: [ReviewCanvasBannerComponent],
      providers: [{ provide: ReviewCanvasService, useValue: canvas }],
    }).compileComponents();
    fixture = TestBed.createComponent(ReviewCanvasBannerComponent);
    fixture.detectChanges();
  });

  function emit(next: Omit<ReviewCanvasState, "agentEditing"> & { agentEditing?: boolean }): void {
    state.next({ agentEditing: false, ...next });
    fixture.detectChanges();
  }

  it("shows nothing while no review is on the canvas", () => {
    expect(banner()).toBeNull();
    expect(legend()).toBeNull();
  });

  it("says editing is paused and offers the original while the changes are shown", () => {
    emit({ review, diff, viewingOriginal: false });

    expect(banner()!.classList).toContain("reviewing");
    expect(banner()!.textContent).toContain("Agent changes pending review");
    expect(legend()!.textContent).toContain("added");
    expect(legend()!.textContent).toContain("modified");
    expect(legend()!.textContent).toContain("removed");

    (banner()!.querySelector("button") as HTMLButtonElement).click();
    expect(canvas.showOriginal).toHaveBeenCalledTimes(1);
  });

  it("says the original is read-only and offers the way back while it is shown", () => {
    emit({ review, diff, viewingOriginal: true });

    expect(banner()!.classList).toContain("original");
    expect(banner()!.textContent).toContain("before the agent's changes");
    expect(legend()).toBeNull();

    (banner()!.querySelector("button") as HTMLButtonElement).click();
    expect(canvas.showChanges).toHaveBeenCalledTimes(1);
    expect(canvas.showOriginal).not.toHaveBeenCalled();
  });

  it("keeps the banner but drops the legend when the changes could not be diffed", () => {
    emit({ review, diff: null, viewingOriginal: false });

    expect(banner()).toBeTruthy();
    expect(legend()).toBeNull();
  });

  it("says editing is paused while a review-mode agent is editing, with nothing to review yet", () => {
    emit({ review: null, diff: null, viewingOriginal: false, agentEditing: true });

    expect(banner()!.classList).toContain("editing");
    expect(banner()!.textContent).toContain("The agent is editing this workflow");
    expect(banner()!.querySelector("button")).toBeNull();
    expect(legend()).toBeNull();
  });

  it("shows the review banner, not the editing one, while a revision runs on a pending review", () => {
    emit({ review, diff, viewingOriginal: false, agentEditing: true });

    expect(fixture.nativeElement.querySelectorAll(".review-canvas-banner").length).toBe(1);
    expect(banner()!.classList).toContain("reviewing");
  });

  it("goes away once the review is resolved", () => {
    emit({ review, diff, viewingOriginal: false });

    emit({ review: null, diff: null, viewingOriginal: false });

    expect(banner()).toBeNull();
  });
});

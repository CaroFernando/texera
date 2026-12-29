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

import { Component } from "@angular/core";
import { AsyncPipe, NgIf } from "@angular/common";
import { Observable } from "rxjs";
import { ReviewCanvasService, ReviewCanvasState } from "../../service/agent/review-canvas.service";

/**
 * Canvas overlay for an agent's pending review: a banner saying editing is paused (or that the
 * original workflow is on screen, read-only) with the switch between the two, and a legend for the
 * review's outline colors. Hidden while no review is on the canvas.
 */
@Component({
  selector: "texera-review-canvas-banner",
  templateUrl: "./review-canvas-banner.component.html",
  styleUrls: ["./review-canvas-banner.component.scss"],
  imports: [NgIf, AsyncPipe],
})
export class ReviewCanvasBannerComponent {
  public readonly state$: Observable<ReviewCanvasState>;

  constructor(private reviewCanvasService: ReviewCanvasService) {
    this.state$ = this.reviewCanvasService.state$;
  }

  public showOriginal(): void {
    this.reviewCanvasService.showOriginal();
  }

  public showChanges(): void {
    this.reviewCanvasService.showChanges();
  }
}

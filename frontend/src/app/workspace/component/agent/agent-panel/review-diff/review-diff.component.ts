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

import { Component, Input } from "@angular/core";
import { NgFor, NgIf } from "@angular/common";
import { isEmptyDiff, PropertyChange, WorkflowDiff } from "../../../../service/agent/workflow-diff";

/** Values longer than this are shortened until the user expands them (UDF code, large blobs). */
const PREVIEW_LENGTH = 60;

/**
 * Renders an agent review's changes: operators added, removed, and modified (property by property,
 * before → after), and links added or removed.
 */
@Component({
  selector: "texera-review-diff",
  templateUrl: "review-diff.component.html",
  styleUrls: ["review-diff.component.scss"],
  imports: [NgIf, NgFor],
})
export class ReviewDiffComponent {
  @Input({ required: true }) diff!: WorkflowDiff;

  /** Changes whose values are shown in full. */
  private expanded = new Set<PropertyChange>();

  public isEmpty(): boolean {
    return isEmptyDiff(this.diff);
  }

  public format(value: unknown): string {
    if (value === undefined) return "(not set)";
    return typeof value === "string" && value !== "" ? value : JSON.stringify(value);
  }

  public preview(change: PropertyChange, value: unknown): string {
    const text = this.format(value);
    return this.expanded.has(change) || text.length <= PREVIEW_LENGTH ? text : text.slice(0, PREVIEW_LENGTH) + "…";
  }

  public isLong(change: PropertyChange): boolean {
    return this.format(change.before).length > PREVIEW_LENGTH || this.format(change.after).length > PREVIEW_LENGTH;
  }

  public isExpanded(change: PropertyChange): boolean {
    return this.expanded.has(change);
  }

  public toggle(change: PropertyChange): void {
    if (!this.expanded.delete(change)) {
      this.expanded.add(change);
    }
  }
}

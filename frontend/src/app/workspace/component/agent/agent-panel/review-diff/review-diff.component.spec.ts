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
import { ReviewDiffComponent } from "./review-diff.component";
import { WorkflowDiff } from "../../../../service/agent/workflow-diff";
import { commonTestProviders } from "../../../../../common/testing/test-utils";

const EMPTY: WorkflowDiff = { added: [], removed: [], modified: [], addedLinks: [], removedLinks: [] };

describe("ReviewDiffComponent", () => {
  let fixture: ComponentFixture<ReviewDiffComponent>;
  let component: ReviewDiffComponent;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ReviewDiffComponent],
      providers: [...commonTestProviders],
    }).compileComponents();
  });

  function render(diff: WorkflowDiff): HTMLElement {
    fixture = TestBed.createComponent(ReviewDiffComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput("diff", diff);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  /** A row's text with its parts spaced, since the template keeps no whitespace between elements. */
  const spaced = (el: Element) =>
    Array.from(el.childNodes)
      .filter(n => n.nodeType !== Node.COMMENT_NODE)
      .map(n => n.textContent!.trim())
      .filter(Boolean)
      .join(" ");
  const rows = (el: HTMLElement, kind: string) => Array.from(el.querySelectorAll(`.diff-row.${kind}`)).map(spaced);

  it("says there is nothing to review for an empty diff", () => {
    const el = render(EMPTY);

    expect(el.textContent).toContain("No changes to the workflow");
    expect(el.querySelectorAll(".diff-row").length).toBe(0);
  });

  it("lists added and removed operators with their type when it differs from the name", () => {
    const el = render({
      ...EMPTY,
      added: [{ operatorID: "op3", operatorType: "Aggregate", displayName: "Count per city" }],
      removed: [{ operatorID: "op2", operatorType: "Filter", displayName: "Filter" }],
    });

    expect(rows(el, "added")).toEqual(["+ Count per city Aggregate"]);
    expect(rows(el, "removed")).toEqual(["− Filter"]);
    expect(el.textContent).not.toContain("No changes");
  });

  it("shows each changed property of a modified operator as before → after", () => {
    const el = render({
      ...EMPTY,
      modified: [
        {
          operatorID: "op1",
          operatorType: "CSVFileScan",
          displayName: "CSVFileScan",
          changes: [
            { path: "fileName", before: "a.csv", after: "b.csv" },
            { path: "limit", before: undefined, after: 10 },
          ],
        },
      ],
    });

    expect(rows(el, "modified")).toEqual(["~ CSVFileScan"]);
    const changes = Array.from(el.querySelectorAll(".diff-change")).map(spaced);
    expect(changes).toEqual(["fileName a.csv → b.csv", "limit (not set) → 10"]);
  });

  it("lists added and removed links by the operators they connect", () => {
    const el = render({
      ...EMPTY,
      addedLinks: [{ source: "Filter", target: "Aggregate", sourceID: "op2", targetID: "op3" }],
      removedLinks: [{ source: "CSVFileScan", target: "Filter", sourceID: "op1", targetID: "op2" }],
    });

    expect(rows(el, "link-added")).toEqual(["+ link Filter → Aggregate"]);
    expect(rows(el, "link-removed")).toEqual(["− link CSVFileScan → Filter"]);
  });

  it("shortens long values and expands one on request", () => {
    const code = "import pandas as pd\n" + "x = 1\n".repeat(40);
    const el = render({
      ...EMPTY,
      modified: [
        {
          operatorID: "op1",
          operatorType: "PythonUDFV2",
          displayName: "PythonUDFV2",
          changes: [{ path: "code", before: "", after: code }],
        },
      ],
    });
    const after = () => el.querySelector(".diff-after")!.textContent!;

    expect(after().length).toBeLessThan(code.length);
    expect(after()).toContain("…");

    (el.querySelector(".diff-more") as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(after()).toBe(code);
    expect(el.querySelector(".diff-more")!.textContent).toContain("less");
  });

  it.each([
    [null, "null"],
    [true, "true"],
    [[1, 2], "[1,2]"],
    [{ a: 1 }, '{"a":1}'],
    ["", '""'],
  ])("formats %p as %s", (value, shown) => {
    render(EMPTY);
    expect(component.format(value)).toBe(shown);
  });
});

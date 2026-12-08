/*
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

import "./test-dom";
import { act, render, screen } from "@testing-library/react";
import * as Y from "yjs";
import { addOperator, type OperatorPredicate } from "@texera-v2/protocol";
import type { Command } from "@texera-v2/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkflowCanvas } from "./WorkflowCanvas";
import type { CanvasSuggestion } from "./preview-mapping";
import { ENTER_MS, LEAVE_MS } from "./suggestion-motion";
import { TOUR_FADE_MS, TOUR_HOLD_MS, TOUR_STOP_MS } from "./agent-tour";

const origin = { name: "motion-test" };

function op(id: string): OperatorPredicate {
  return {
    operatorID: id,
    operatorType: "Filter",
    operatorVersion: "1",
    operatorProperties: {},
    inputPorts: [{ portID: "input-0" }],
    outputPorts: [{ portID: "output-0" }],
    showAdvanced: false,
  };
}

function docWithA(): Y.Doc {
  const doc = new Y.Doc();
  addOperator(doc, op("a"), { x: 0, y: 0 }, origin);
  return doc;
}

const addCommand = (id: string, at: number): Command => ({
  id: `cmd-${id}`,
  op: "addOperator",
  operator: op(id),
  position: { x: at, y: 0 },
  rationale: "",
});

const proposal = (id: string, commands: Command[]): CanvasSuggestion => ({
  id,
  kind: "proposal",
  number: 1,
  agentName: "Texera",
  originLabel: null,
  commands,
  createdAt: "2026-12-07T10:00:00Z",
});

const draft = (id: string, commands: Command[]): CanvasSuggestion => ({
  id,
  kind: "draft",
  number: null,
  agentName: "Texera",
  originLabel: null,
  commands,
  createdAt: "2026-12-07T10:00:00Z",
});

const nodeRoot = (container: HTMLElement, id: string) =>
  container.querySelector(`.react-flow__node[data-id="${id}"] > div`) as HTMLElement | null;

function setReducedMotion(matches: boolean) {
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: matches && q === "(prefers-reduced-motion: reduce)" }));
}

describe("WorkflowCanvas motion", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("plays the enter class only on the first render of a ghost id", () => {
    const doc = docWithA();
    // The first loaded list (empty) is the baseline; the proposal arrives afterwards.
    const { container, rerender } = render(
      <WorkflowCanvas doc={doc} origin={origin} selection={[]} onSelectionChange={() => {}} suggestions={[]} />,
    );
    rerender(
      <WorkflowCanvas
        doc={doc}
        origin={origin}
        selection={[]}
        onSelectionChange={() => {}}
        suggestions={[proposal("p1", [addCommand("c", 400)])]}
      />,
    );
    expect(nodeRoot(container, "c")?.classList.contains("tx-ghost-enter")).toBe(true);
    expect(container.querySelector('.react-flow__node[data-id="c"] .tx-sparkle')).not.toBeNull();

    // Re-render with the same ghost: the item already played, no new animation.
    act(() => {
      vi.advanceTimersByTime(ENTER_MS);
    });
    rerender(
      <WorkflowCanvas
        doc={doc}
        origin={origin}
        selection={[]}
        onSelectionChange={() => {}}
        suggestions={[proposal("p1", [addCommand("c", 400)])]}
      />,
    );
    expect(nodeRoot(container, "c")?.classList.contains("tx-ghost-enter")).toBe(false);
  });

  it("keeps a vanished ghost in the DOM as leaving, then removes it", () => {
    const doc = docWithA();
    const { container, rerender } = render(
      <WorkflowCanvas
        doc={doc}
        origin={origin}
        selection={[]}
        onSelectionChange={() => {}}
        suggestions={[proposal("p1", [addCommand("c", 400)])]}
      />,
    );
    rerender(<WorkflowCanvas doc={doc} origin={origin} selection={[]} onSelectionChange={() => {}} suggestions={[]} />);
    expect(nodeRoot(container, "c")?.classList.contains("tx-leave")).toBe(true);
    act(() => {
      vi.advanceTimersByTime(LEAVE_MS);
    });
    expect(container.querySelector('.react-flow__node[data-id="c"]')).toBeNull();
  });

  it("tours the Texera badge over the draft's operators, holds, then fades out", () => {
    const doc = docWithA();
    const { container, rerender } = render(
      <WorkflowCanvas
        doc={doc}
        origin={origin}
        selection={[]}
        onSelectionChange={() => {}}
        suggestions={[draft("d1", [addCommand("c", 400)])]}
      />,
    );
    expect(screen.getByText("Texera")).toBeInTheDocument();
    rerender(<WorkflowCanvas doc={doc} origin={origin} selection={[]} onSelectionChange={() => {}} suggestions={[]} />);
    // The tour still runs after the draft is gone: one stop, then the hold.
    act(() => {
      vi.advanceTimersByTime(TOUR_STOP_MS);
    });
    expect(screen.getByText("Texera")).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(TOUR_HOLD_MS);
    });
    expect(screen.getByText("Texera").parentElement?.classList.contains("tx-agent-badge-fading")).toBe(true);
    act(() => {
      vi.advanceTimersByTime(TOUR_FADE_MS);
    });
    expect(screen.queryByText("Texera")).toBeNull();
    expect(container.querySelector(".tx-agent-badge")).toBeNull();
  });

  it("plays no motion classes under prefers-reduced-motion, but still shows the badge", () => {
    setReducedMotion(true);
    const doc = docWithA();
    const { container, rerender } = render(
      <WorkflowCanvas
        doc={doc}
        origin={origin}
        selection={[]}
        onSelectionChange={() => {}}
        suggestions={[draft("d1", [addCommand("c", 400)])]}
      />,
    );
    expect(nodeRoot(container, "c")?.className).not.toMatch(/tx-/);
    expect(container.querySelector(".tx-sparkle")).toBeNull();
    expect(screen.getByText("Texera")).toBeInTheDocument();

    rerender(<WorkflowCanvas doc={doc} origin={origin} selection={[]} onSelectionChange={() => {}} suggestions={[]} />);
    // No leaving ghost under reduced motion: the ghost is gone at once.
    expect(container.querySelector('.react-flow__node[data-id="c"]')).toBeNull();
  });
});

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
import { act, renderHook } from "@testing-library/react";
import type { OperatorPredicate } from "@texera-v2/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SuggestionItem, SuggestionPlan } from "./preview-mapping";
import { ENTER_MS, LEAVE_MS, MATERIALIZE_MS } from "./suggestion-motion";
import { useSuggestionMotion } from "./use-suggestion-motion";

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

const item = (suggestionId: string): SuggestionItem => ({
  kind: "added",
  rationales: [],
  changes: [],
  suggestionId,
  draft: false,
  tag: "#1",
  agentName: "Texera",
  originLabel: null,
  moreCount: 0,
});

/** A plan with one ghost operator "c" from suggestion p1. */
function ghostPlan(): SuggestionPlan {
  return {
    operators: { c: item("p1") },
    links: {},
    ghostOperators: [{ operator: op("c"), position: { x: 400, y: 0 } }],
    ghostLinks: [],
    errors: [],
    touched: { p1: { operatorIds: ["c"], linkIds: [] } },
  };
}

const NO_LIVE = new Set<string>();
const LIVE_C = new Set(["c"]);
const NO_LINKS = new Set<string>();

function setReducedMotion(matches: boolean) {
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: matches && q === "(prefers-reduced-motion: reduce)" }));
}

describe("useSuggestionMotion", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("marks a newly drawn item as entering, and drops the mark after ENTER_MS", () => {
    const { result } = renderHook(({ plan }) => useSuggestionMotion(plan, NO_LIVE, NO_LINKS), {
      initialProps: { plan: ghostPlan() as SuggestionPlan | null },
    });
    expect(result.current.nodes.c).toBe("enter");
    act(() => {
      vi.advanceTimersByTime(ENTER_MS);
    });
    expect(result.current.nodes.c).toBeUndefined();
  });

  it("does not replay enter for the same item on a new plan object", () => {
    const { result, rerender } = renderHook(({ plan }) => useSuggestionMotion(plan, NO_LIVE, NO_LINKS), {
      initialProps: { plan: ghostPlan() as SuggestionPlan | null },
    });
    act(() => {
      vi.advanceTimersByTime(ENTER_MS);
    });
    rerender({ plan: ghostPlan() });
    expect(result.current.nodes.c).toBeUndefined();
  });

  it("keeps a vanished ghost as leaving for LEAVE_MS, then drops it", () => {
    const { result, rerender } = renderHook(({ plan }) => useSuggestionMotion(plan, NO_LIVE, NO_LINKS), {
      initialProps: { plan: ghostPlan() as SuggestionPlan | null },
    });
    rerender({ plan: null });
    expect(result.current.leavingGhosts.map(g => g.operator.operatorID)).toEqual(["c"]);
    act(() => {
      vi.advanceTimersByTime(LEAVE_MS - 1);
    });
    expect(result.current.leavingGhosts).toHaveLength(1);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.leavingGhosts).toHaveLength(0);
  });

  it("materializes a ghost whose id became a live operator, and does not keep it as leaving", () => {
    const { result, rerender } = renderHook(
      ({ plan, live }: { plan: SuggestionPlan | null; live: Set<string> }) => useSuggestionMotion(plan, live, NO_LINKS),
      { initialProps: { plan: ghostPlan() as SuggestionPlan | null, live: NO_LIVE } },
    );
    rerender({ plan: null, live: LIVE_C });
    expect(result.current.nodes.c).toBe("materialize");
    expect(result.current.leavingGhosts).toHaveLength(0);
    act(() => {
      vi.advanceTimersByTime(MATERIALIZE_MS);
    });
    expect(result.current.nodes.c).toBeUndefined();
  });

  it("plays nothing under prefers-reduced-motion", () => {
    setReducedMotion(true);
    const { result, rerender } = renderHook(({ plan }) => useSuggestionMotion(plan, NO_LIVE, NO_LINKS), {
      initialProps: { plan: ghostPlan() as SuggestionPlan | null },
    });
    expect(result.current.nodes).toEqual({});
    rerender({ plan: null });
    expect(result.current.leavingGhosts).toEqual([]);
  });
});

/** A plan with one ghost operator `opId` from suggestion `sid`. */
function planFor(sid: string, opId: string): SuggestionPlan {
  return {
    operators: { [opId]: { ...item(sid) } },
    links: {},
    ghostOperators: [{ operator: op(opId), position: { x: 400, y: 0 } }],
    ghostLinks: [],
    errors: [],
    touched: { [sid]: { operatorIds: [opId], linkIds: [] } },
  };
}

describe("useSuggestionMotion identity", () => {
  it("returns the same object across re-renders with the same plan", () => {
    const plan = planFor("p1", "c");
    const { result, rerender } = renderHook(
      ({ p }: { p: SuggestionPlan }) => useSuggestionMotion(p, NO_LIVE, NO_LINKS),
      {
        initialProps: { p: plan },
      },
    );
    const first = result.current;
    rerender({ p: plan });
    expect(result.current).toBe(first);
  });

  it("keeps nodes, edges and leaving lists when a rebuilt plan has the same content (e.g. during a drag)", () => {
    const { result, rerender } = renderHook(
      ({ p }: { p: SuggestionPlan }) => useSuggestionMotion(p, NO_LIVE, NO_LINKS),
      {
        initialProps: { p: planFor("p1", "c") },
      },
    );
    const first = result.current;
    rerender({ p: planFor("p1", "c") });
    expect(result.current.nodes).toBe(first.nodes);
    expect(result.current.edges).toBe(first.edges);
    expect(result.current.leavingGhosts).toBe(first.leavingGhosts);
    expect(result.current.leavingLinks).toBe(first.leavingLinks);
  });
});

describe("useSuggestionMotion baseline", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("plays no enter motion for suggestions pending at the baseline, but does for new ones", () => {
    const baseline = new Set(["p1"]);
    const { result, rerender } = renderHook(
      ({ p }: { p: SuggestionPlan }) => useSuggestionMotion(p, NO_LIVE, NO_LINKS, baseline),
      { initialProps: { p: planFor("p1", "c") } },
    );
    expect(result.current.nodes.c).toBeUndefined();

    rerender({ p: planFor("p2", "d") });
    expect(result.current.nodes.d).toBe("enter");
  });
});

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

import { act, renderHook } from "@testing-library/react";
import type { Command, OperatorPredicate, Point } from "@texera-v2/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CanvasSuggestion } from "./preview-mapping";
import {
  TOUR_FADE_MS,
  TOUR_HOLD_MS,
  TOUR_STOP_MS,
  advanceStop,
  endFade,
  endHold,
  initialTour,
  observeTour,
  startIfIdle,
  tourTarget,
  type TourState,
} from "./agent-tour";
import { useAgentTour } from "./use-suggestion-motion";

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

const addOp = (id: string): Command => ({
  id: `add-${id}`,
  op: "addOperator",
  operator: op(id),
  position: { x: 0, y: 0 },
  rationale: "",
});
const disable = (id: string): Command => ({
  id: `dis-${id}`,
  op: "setDisabled",
  operatorId: id,
  disabled: true,
  rationale: "",
});
const link = (from: string, to: string): Command => ({
  id: `link-${from}-${to}`,
  op: "addLink",
  link: {
    linkID: `l-${from}-${to}`,
    source: { operatorID: from, portID: "output-0" },
    target: { operatorID: to, portID: "input-0" },
  },
  rationale: "",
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

const proposal = (id: string, commands: Command[]): CanvasSuggestion => ({
  id,
  kind: "proposal",
  number: 1,
  agentName: "Texera",
  originLabel: null,
  commands,
  createdAt: "2026-12-07T10:00:00Z",
});

/** Observes `list` on top of `state` and starts the tour if it is idle. */
function observed(state: TourState, list: CanvasSuggestion[], reduced = false): TourState {
  return startIfIdle(observeTour(state, list, reduced));
}

describe("observeTour: what tours", () => {
  it("does not tour a proposal already in the first loaded list", () => {
    const pending = proposal("p0", [addOp("c")]);
    const s = observed(initialTour(), [pending]);
    expect(s.phase).toBe("idle");
    expect(s.queue).toEqual([]);
    expect(s.current).toBeNull();
  });

  it("takes no baseline while suggestions are undefined (not loaded)", () => {
    const pending = [proposal("p1", [addOp("c")]), proposal("p2", [addOp("d")])];
    let s = observeTour(initialTour(), undefined, false);
    expect(s.baseline).toBeNull();
    s = observed(s, pending);
    expect(s.phase).toBe("idle");
    expect(s.queue).toEqual([]);
    const later = [...pending, proposal("p3", [addOp("e")])];
    s = observed(s, later);
    expect(s.phase).toBe("touring");
    expect(s.current).toBe("e");
  });

  it("tours a proposal that appears after mount", () => {
    // The first loaded list (empty) is the baseline; the proposal arrives later.
    const loaded = observeTour(initialTour(), [], false);
    const s = observed(loaded, [proposal("p1", [addOp("c")])]);
    expect(s.phase).toBe("touring");
    expect(s.current).toBe("c");
  });

  it("tours a live draft even if it was pending at mount", () => {
    const d = draft("d1", [addOp("c")]);
    const s = observed(initialTour(), [d]);
    expect(s.phase).toBe("touring");
    expect(s.current).toBe("c");
  });

  it("visits operators in command order, skipping removeLink and operators already toured", () => {
    const cmds: Command[] = [
      addOp("c"),
      disable("b"),
      { id: "x", op: "removeLink", linkId: "l9", rationale: "" },
      link("a", "d"),
    ];
    const s = observed(initialTour(), [draft("d1", cmds)]);
    expect(s.current).toBe("c");
    expect(s.queue).toEqual(["b", "d"]);
  });

  it("visits an operator once even when several commands touch it", () => {
    const s = observed(initialTour(), [draft("d1", [addOp("c"), disable("c"), link("a", "c")])]);
    expect(s.current).toBe("c");
    expect(s.queue).toEqual([]);
  });
});

describe("observeTour: stepping", () => {
  it("glides one stop per dwell, ends on the last stop, then holds and fades", () => {
    let s = observed(initialTour(), [draft("d1", [addOp("c"), disable("b")])]);
    expect(s.current).toBe("c");
    s = advanceStop(s);
    expect(s).toMatchObject({ current: "b", phase: "touring", queue: [] });
    s = advanceStop(s);
    expect(s.phase).toBe("hold");
    expect(s.current).toBe("b");
    s = endHold(s);
    expect(s.phase).toBe("fade");
    s = endFade(s);
    expect(s).toMatchObject({ phase: "idle", current: null });
  });

  it("appends stops that arrive mid-tour and keeps the current stop", () => {
    let s = observed(initialTour(), [draft("d1", [addOp("c")])]);
    s = observeTour(s, [draft("d1", [addOp("c"), disable("b")])], false);
    expect(s.current).toBe("c");
    expect(s.queue).toEqual(["b"]);
    s = advanceStop(s);
    expect(s.current).toBe("b");
  });

  it("does not restart the tour when a draft turns into its proposal with the same operators", () => {
    let s = observed(initialTour(), [draft("d1", [addOp("c"), disable("b")])]);
    s = advanceStop(s);
    s = advanceStop(s);
    expect(s.phase).toBe("hold");
    const after = startIfIdle(observeTour(s, [proposal("p1", [addOp("c"), disable("b")])], false));
    expect(after.phase).toBe("hold");
    expect(after.queue).toEqual([]);
    expect(after.current).toBe("b");
  });

  it("returns the same state object when nothing new arrived", () => {
    const d = draft("d1", [addOp("c")]);
    const s = observed(initialTour(), [d]);
    expect(observeTour(s, [d], false)).toBe(s);
  });

  it("under reduced motion, jumps to the last stop and holds, with no tour", () => {
    const s = observed(initialTour(), [draft("d1", [addOp("c"), disable("b")])], true);
    expect(s).toMatchObject({ phase: "hold", current: "b", queue: [] });
  });
});

describe("tourTarget", () => {
  const positions: Record<string, Point> = { c: { x: 400, y: 100 } };

  it("is the current stop's position", () => {
    const s = observed(initialTour(), [draft("d1", [addOp("c")])]);
    expect(tourTarget(s, id => positions[id])).toEqual({ id: "c", x: 400, y: 100 });
  });

  it("is null without a current stop or without a position for it", () => {
    expect(tourTarget(initialTour(), id => positions[id])).toBeNull();
    const s = observed(initialTour(), [draft("d1", [disable("zz")])]);
    expect(tourTarget(s, id => positions[id])).toBeNull();
  });
});

describe("useAgentTour timing", () => {
  const positions: Record<string, Point> = {
    a: { x: 0, y: 0 },
    b: { x: 200, y: 0 },
    c: { x: 400, y: 0 },
    d: { x: 600, y: 0 },
  };
  const at = (id: string) => positions[id];

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("visits each stop every TOUR_STOP_MS, holds TOUR_HOLD_MS after the last, then fades", () => {
    const cmds = [addOp("c"), disable("b"), link("a", "d")];
    const { result, rerender } = renderHook(({ s }: { s: CanvasSuggestion[] }) => useAgentTour(s, at), {
      initialProps: { s: [] as CanvasSuggestion[] },
    });
    expect(result.current.visible).toBe(false);

    rerender({ s: [draft("d1", cmds)] });
    expect(result.current.target?.id).toBe("c");
    act(() => vi.advanceTimersByTime(TOUR_STOP_MS));
    expect(result.current.target?.id).toBe("b");
    act(() => vi.advanceTimersByTime(TOUR_STOP_MS));
    expect(result.current.target?.id).toBe("d");
    expect(result.current.visible).toBe(true);
    expect(result.current.fading).toBe(false);

    act(() => vi.advanceTimersByTime(TOUR_STOP_MS));
    act(() => vi.advanceTimersByTime(TOUR_HOLD_MS - 1));
    expect(result.current.fading).toBe(false);
    act(() => vi.advanceTimersByTime(1));
    expect(result.current.fading).toBe(true);
    act(() => vi.advanceTimersByTime(TOUR_FADE_MS));
    expect(result.current.visible).toBe(false);
  });

  it("a proposal pending at mount does not show the badge", () => {
    const pending = proposal("p0", [addOp("c")]);
    const { result } = renderHook(() => useAgentTour([pending], at));
    expect(result.current.visible).toBe(false);
    act(() => vi.advanceTimersByTime(TOUR_STOP_MS * 3));
    expect(result.current.visible).toBe(false);
  });

  it("keeps touring stops that arrive mid-tour", () => {
    const { result, rerender } = renderHook(({ s }: { s: CanvasSuggestion[] }) => useAgentTour(s, at), {
      initialProps: { s: [draft("d1", [addOp("c")])] },
    });
    expect(result.current.target?.id).toBe("c");
    rerender({ s: [draft("d1", [addOp("c"), disable("a")])] });
    act(() => vi.advanceTimersByTime(TOUR_STOP_MS));
    expect(result.current.target?.id).toBe("a");
  });

  it("keeps the badge on its last stop after the draft's ghost leaves the canvas", () => {
    let live: Record<string, Point> = { ...positions };
    const { result, rerender } = renderHook(({ s }: { s: CanvasSuggestion[] }) => useAgentTour(s, id => live[id]), {
      initialProps: { s: [draft("d1", [addOp("c")])] },
    });
    live = { a: positions.a };
    rerender({ s: [] });
    expect(result.current.target?.id).toBe("c");
    expect(result.current.visible).toBe(true);
  });

  it("does not tour pending proposals when they load, only ones that come after", () => {
    const p1 = proposal("p1", [addOp("c")]);
    const p2 = proposal("p2", [addOp("d")]);
    const { result, rerender } = renderHook(({ s }: { s: CanvasSuggestion[] | undefined }) => useAgentTour(s, at), {
      initialProps: { s: undefined as CanvasSuggestion[] | undefined },
    });
    rerender({ s: [p1, p2] });
    expect(result.current.visible).toBe(false);
    act(() => vi.advanceTimersByTime(TOUR_STOP_MS * 3));
    expect(result.current.visible).toBe(false);

    rerender({ s: [p1, p2, proposal("p3", [addOp("a")])] });
    expect(result.current.target?.id).toBe("a");
  });
});

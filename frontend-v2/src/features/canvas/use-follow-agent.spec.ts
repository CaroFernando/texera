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
import type { RefObject } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FOLLOW_PAUSE_MS, OPERATOR_SIZE } from "./suggestion-motion";
import { useFollowAgent } from "./use-follow-agent";
import type { BadgeTarget } from "./suggestion-motion";

const rf = vi.hoisted(() => ({
  viewport: { x: 0, y: 0, zoom: 1 },
  setCenter: vi.fn(),
  getViewport: vi.fn(),
}));

vi.mock("@xyflow/react", () => ({
  useReactFlow: () => ({ getViewport: rf.getViewport, setCenter: rf.setCenter }),
}));

/** A 1000x800 canvas. */
const container = { current: { clientWidth: 1000, clientHeight: 800 } } as unknown as RefObject<HTMLElement>;

function setReducedMotion(matches: boolean) {
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: matches && q === "(prefers-reduced-motion: reduce)" }));
}

type Props = { enabled: boolean; target: BadgeTarget | null };

describe("useFollowAgent", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    rf.setCenter.mockReset();
    rf.getViewport.mockImplementation(() => rf.viewport);
    rf.viewport = { x: 0, y: 0, zoom: 1 };
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const outside: BadgeTarget = { id: "c", x: 2000, y: 0 };
  const visible: BadgeTarget = { id: "c", x: 100, y: 100 };

  it("centres on a target outside the view, keeping the zoom, for 500 ms", () => {
    renderHook(({ enabled, target }: Props) => useFollowAgent({ enabled, target, containerRef: container }), {
      initialProps: { enabled: true, target: outside },
    });
    expect(rf.setCenter).toHaveBeenCalledTimes(1);
    expect(rf.setCenter).toHaveBeenCalledWith(2000 + OPERATOR_SIZE / 2, OPERATOR_SIZE / 2, { zoom: 1, duration: 500 });
  });

  it("does nothing when follow is disabled", () => {
    renderHook(({ enabled, target }: Props) => useFollowAgent({ enabled, target, containerRef: container }), {
      initialProps: { enabled: false, target: outside },
    });
    expect(rf.setCenter).not.toHaveBeenCalled();
  });

  it("does not move the camera when the target is comfortably visible", () => {
    renderHook(({ enabled, target }: Props) => useFollowAgent({ enabled, target, containerRef: container }), {
      initialProps: { enabled: true, target: visible },
    });
    expect(rf.setCenter).not.toHaveBeenCalled();
  });

  it("skips a new target within FOLLOW_PAUSE_MS after a user move, and follows it once the pause is over", () => {
    const { result, rerender } = renderHook(
      ({ enabled, target }: Props) => useFollowAgent({ enabled, target, containerRef: container }),
      { initialProps: { enabled: true, target: null as BadgeTarget | null } },
    );
    // A user pan (event present) starts the pause.
    act(() => result.current.onUserMove({ type: "mousedown" }));
    rerender({ enabled: true, target: outside });
    expect(rf.setCenter).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(FOLLOW_PAUSE_MS - 1);
    });
    rerender({ enabled: true, target: { ...outside } });
    expect(rf.setCenter).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    rerender({ enabled: true, target: { id: "d", x: 3000, y: 0 } });
    expect(rf.setCenter).toHaveBeenCalledTimes(1);
    expect(rf.setCenter.mock.calls[0][0]).toBe(3000 + OPERATOR_SIZE / 2);
  });

  it("does not count programmatic moves (no event) as user moves", () => {
    const { result, rerender } = renderHook(
      ({ enabled, target }: Props) => useFollowAgent({ enabled, target, containerRef: container }),
      { initialProps: { enabled: true, target: null as BadgeTarget | null } },
    );
    act(() => result.current.onUserMove(null));
    rerender({ enabled: true, target: outside });
    expect(rf.setCenter).toHaveBeenCalledTimes(1);
  });

  it("jumps instantly (duration 0) under prefers-reduced-motion", () => {
    setReducedMotion(true);
    renderHook(({ enabled, target }: Props) => useFollowAgent({ enabled, target, containerRef: container }), {
      initialProps: { enabled: true, target: outside },
    });
    expect(rf.setCenter).toHaveBeenCalledWith(2000 + OPERATOR_SIZE / 2, OPERATOR_SIZE / 2, { zoom: 1, duration: 0 });
  });
});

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

import { useEffect, useMemo, useRef, useState } from "react";
import type { Point } from "@texera-v2/protocol";
import { prefersReducedMotion } from "@/lib/motion";
import type { CanvasSuggestion, SuggestionPlan } from "./preview-mapping";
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
} from "./agent-tour";
import {
  applyClear,
  initialMotion,
  stepSuggestionMotion,
  type BadgeTarget,
  type GhostSnapshot,
  type LinkSnapshot,
  type MotionKind,
  type MotionState,
} from "./suggestion-motion";

export interface SuggestionMotion {
  /** Motion per flow node id (live operators and ghosts). */
  nodes: Record<string, MotionKind>;
  /** Motion per edge id (ghost links, removed links). */
  edges: Record<string, MotionKind>;
  /** Ghosts that vanished without becoming real; drawn non-interactive until they leave. */
  leavingGhosts: GhostSnapshot[];
  leavingLinks: LinkSnapshot[];
}

/**
 * The ids of the suggestions that were pending when the suggestions first loaded (`undefined` = not loaded: null).
 * Their items play no motion and no tour. Taken during render at the first defined list, then kept.
 */
export function useSuggestionBaseline(
  suggestions: readonly CanvasSuggestion[] | undefined,
): ReadonlySet<string> | null {
  const [baseline, setBaseline] = useState<ReadonlySet<string> | null>(null);
  if (baseline === null && suggestions !== undefined) {
    const ids = new Set(suggestions.map(s => s.id));
    setBaseline(ids);
    return ids;
  }
  return baseline;
}

/**
 * Tracks what the canvas draws from the suggestion plan and returns the motion each element plays. Each item plays
 * "enter" once per canvas instance, unless it belongs to a baseline suggestion. Under prefers-reduced-motion nothing
 * moves. The state is computed during render (no setState in an effect body); only the timers that clear it run in
 * effects. The returned object keeps its identity until something actually changes.
 *
 * `liveOpIds` / `liveLinkIds` are the ids of the live doc: a ghost whose id shows up there has materialized.
 */
export function useSuggestionMotion(
  plan: SuggestionPlan | null,
  liveOpIds: ReadonlySet<string>,
  liveLinkIds: ReadonlySet<string>,
  baselineIds: ReadonlySet<string> | null = null,
): SuggestionMotion {
  const [state, setState] = useState<MotionState>(initialMotion);
  const stale = state.plan !== plan || state.liveOpIds !== liveOpIds || state.liveLinkIds !== liveLinkIds;
  const current = stale
    ? stepSuggestionMotion(state, plan, liveOpIds, liveLinkIds, prefersReducedMotion(), baselineIds)
    : state;
  if (stale) setState(current);

  const timersRef = useRef(new Set<ReturnType<typeof setTimeout>>());
  // Each new set of pending clears schedules its timers once. Existing timers are not cancelled by later steps.
  useEffect(() => {
    const timers = timersRef.current;
    for (const p of state.pending) {
      const t = setTimeout(() => {
        timers.delete(t);
        setState(cur => applyClear(cur, p));
      }, p.ms);
      timers.add(t);
    }
  }, [state.pending]);
  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const t of timers) clearTimeout(t);
      timers.clear();
    };
  }, []);

  const { nodes, edges, leavingGhosts, leavingLinks } = current;
  return useMemo(() => ({ nodes, edges, leavingGhosts, leavingLinks }), [nodes, edges, leavingGhosts, leavingLinks]);
}

export interface AgentBadgeState {
  /** Operator the badge is at, when it has a position. */
  target: BadgeTarget | null;
  /** The tour is running or holding (the badge is shown). */
  visible: boolean;
  /** Fading out after the hold. */
  fading: boolean;
}

/**
 * Agent tour badge (see agent-tour.ts): visits the operators the agent just touched, in command order, one stop
 * every TOUR_STOP_MS. It stays TOUR_HOLD_MS after the last stop, then fades for TOUR_FADE_MS.
 * `positionOf` gives an operator's flow position (live, ghost or being dragged); it is only called for the current
 * stop. `undefined` suggestions (not loaded, or hidden) change nothing.
 */
export function useAgentTour(
  suggestions: readonly CanvasSuggestion[] | undefined,
  positionOf: (id: string) => Point | undefined,
): AgentBadgeState {
  const [tour, setTour] = useState(initialTour);
  const next = startIfIdle(observeTour(tour, suggestions, prefersReducedMotion()));
  if (next !== tour) setTour(next);

  useEffect(() => {
    if (tour.phase === "touring") {
      const t = setTimeout(() => setTour(advanceStop), TOUR_STOP_MS);
      return () => clearTimeout(t);
    }
    if (tour.phase === "hold") {
      const t = setTimeout(() => setTour(endHold), TOUR_HOLD_MS);
      return () => clearTimeout(t);
    }
    if (tour.phase === "fade") {
      const t = setTimeout(() => setTour(endFade), TOUR_FADE_MS);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [tour.phase, tour.current]);

  // A stop's ghost leaves the canvas when its draft ends: keep the last position seen for the current stop.
  const resolved = tourTarget(next, positionOf);
  const [lastSeen, setLastSeen] = useState<BadgeTarget | null>(null);
  if (
    resolved &&
    !(lastSeen && lastSeen.id === resolved.id && lastSeen.x === resolved.x && lastSeen.y === resolved.y)
  ) {
    setLastSeen(resolved);
  }
  const target = resolved ?? (lastSeen && lastSeen.id === next.current ? lastSeen : null);

  return {
    target,
    visible: next.phase !== "idle",
    fading: next.phase === "fade",
  };
}

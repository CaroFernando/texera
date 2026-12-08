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

import type { Point } from "@texera-v2/protocol";
import type { CanvasSuggestion } from "./preview-mapping";
import { sortSuggestions } from "./preview-mapping";
import { commandTargetOpId, type BadgeTarget } from "./suggestion-motion";

/**
 * The agent tour: the badge visits every operator the agent just touched, in command order.
 * "Activity" is a live draft, or a suggestion that first appeared on this client after the page loaded
 * (suggestions already pending at load are baseline, not activity). Each operator is toured once, so a draft that
 * turns into its proposal does not restart the tour.
 */

/** Dwell on each stop; the badge glides there (CSS transition) at the start of the dwell. */
export const TOUR_STOP_MS = 700;
/** Visible this long after the last stop, before the fade. */
export const TOUR_HOLD_MS = 2500;
/** Fade-out of the badge once the hold is over. */
export const TOUR_FADE_MS = 1000;
/** Upper bound on remembered command ids, so the tour state does not grow with the session. */
const TOURED_CAP = 500;
export type TourPhase = "idle" | "touring" | "hold" | "fade";

export interface TourState {
  /** Suggestion ids pending when the suggestions first loaded: not activity. null until they load. */
  baseline: Record<string, true> | null;
  /** Command ids already toured (queued or visited). A command is toured once; the newest TOURED_CAP are kept. */
  toured: Record<string, true>;
  /** Stops waiting to be visited. */
  queue: string[];
  /** The stop the badge is at (or last was at). */
  current: string | null;
  phase: TourPhase;
}

export function initialTour(): TourState {
  return { baseline: null, toured: {}, queue: [], current: null, phase: "idle" };
}

/**
 * Queues the operators that live drafts and new suggestions touch. Each command is toured once (by command id), so a
 * later suggestion touching the same operator gets a visit, while a draft that turns into its proposal (same commands)
 * does not restart the tour. A stop already queued or current is not queued again. The baseline is the first defined
 * list: suggestions in it are not activity. `undefined` (not loaded) changes nothing. Returns the same state object
 * when nothing changed (so a render-time update does not loop). Under reduced motion there is no tour: the badge
 * jumps to the last new stop and holds.
 */
export function observeTour(
  state: TourState,
  suggestions: readonly CanvasSuggestion[] | undefined,
  reduced: boolean,
): TourState {
  if (suggestions === undefined) return state;
  const baseline = state.baseline ?? Object.fromEntries(suggestions.map(s => [s.id, true as const]));
  const stops: string[] = [];
  const newCommands: string[] = [];
  for (const s of sortSuggestions([...suggestions])) {
    if (s.kind !== "draft" && baseline[s.id]) continue;
    for (const cmd of s.commands) {
      const id = commandTargetOpId(cmd);
      if (id === null || state.toured[cmd.id] || newCommands.includes(cmd.id)) continue;
      newCommands.push(cmd.id);
      if (stops.includes(id) || state.queue.includes(id) || state.current === id) continue;
      stops.push(id);
    }
  }
  if (newCommands.length === 0 && baseline === state.baseline) return state;

  const toured = capped({ ...state.toured, ...Object.fromEntries(newCommands.map(c => [c, true as const])) });
  const next = { ...state, toured, baseline };
  if (stops.length === 0) return next;
  if (reduced) return { ...next, queue: [], current: stops[stops.length - 1], phase: "hold" };
  return { ...next, queue: [...state.queue, ...stops] };
}

/** Keeps the newest TOURED_CAP keys (object keys keep insertion order). */
function capped(toured: Record<string, true>): Record<string, true> {
  const keys = Object.keys(toured);
  if (keys.length <= TOURED_CAP) return toured;
  const out: Record<string, true> = {};
  for (const k of keys.slice(keys.length - TOURED_CAP)) out[k] = true;
  return out;
}

/** Starts a tour when there are stops waiting and no tour is running. Returns the same state otherwise. */
export function startIfIdle(state: TourState): TourState {
  if (state.phase === "touring" || state.queue.length === 0) return state;
  const [first, ...rest] = state.queue;
  return { ...state, queue: rest, current: first, phase: "touring" };
}

/** A stop's dwell is over: glide to the next queued stop, or end the tour on the last one. */
export function advanceStop(state: TourState): TourState {
  if (state.phase !== "touring") return state;
  if (state.queue.length === 0) return { ...state, phase: "hold" };
  const [next, ...rest] = state.queue;
  return { ...state, queue: rest, current: next };
}

export function endHold(state: TourState): TourState {
  return state.phase === "hold" ? { ...state, phase: "fade" } : state;
}

export function endFade(state: TourState): TourState {
  return state.phase === "fade" ? { ...state, phase: "idle", current: null } : state;
}

/**
 * Where the badge is drawn: the current stop's operator, when it has a position. Looks up one id, so nothing is
 * computed while the tour is idle.
 */
export function tourTarget(state: TourState, positionOf: (id: string) => Point | undefined): BadgeTarget | null {
  if (state.current === null) return null;
  const p = positionOf(state.current);
  return p ? { id: state.current, x: p.x, y: p.y } : null;
}

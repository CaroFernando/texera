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

import type { OperatorPredicate } from "@texera-v2/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SuggestionItem, SuggestionPlan } from "./preview-mapping";
import { prefersReducedMotion } from "@/lib/motion";
import {
  FOLLOW_PAUSE_MS,
  ghostSnapshots,
  isComfortablyVisible,
  leavingItems,
  materializedOpIds,
  motionKey,
  shouldFollow,
  unseenKeys,
} from "./suggestion-motion";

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

describe("motionKey and unseenKeys", () => {
  it("reports only keys not seen before, once each, in order", () => {
    const seen = new Set([motionKey("op", "p1", "a")]);
    const keys = [motionKey("op", "p1", "a"), motionKey("op", "p1", "b"), motionKey("op", "p1", "b")];
    expect(unseenKeys(seen, keys)).toEqual([motionKey("op", "p1", "b")]);
  });

  it("treats the same id in a different suggestion as new", () => {
    const seen = new Set([motionKey("op", "p1", "a")]);
    expect(unseenKeys(seen, [motionKey("op", "p2", "a")])).toEqual([motionKey("op", "p2", "a")]);
  });

  it("does not mutate the seen set", () => {
    const seen = new Set<string>();
    unseenKeys(seen, ["x"]);
    expect(seen.size).toBe(0);
  });
});

describe("ghostSnapshots", () => {
  it("pairs each ghost operator with its item and position", () => {
    const plan: SuggestionPlan = {
      operators: { c: item("p1") },
      links: {},
      ghostOperators: [{ operator: op("c"), position: { x: 5, y: 6 } }],
      ghostLinks: [],
      errors: [],
      touched: {},
    };
    expect(ghostSnapshots(plan)).toEqual([{ operator: op("c"), position: { x: 5, y: 6 }, item: item("p1") }]);
    expect(ghostSnapshots(null)).toEqual([]);
  });
});

describe("materializedOpIds", () => {
  it("returns live operators whose id was a ghost", () => {
    expect(materializedOpIds(["a", "c"], new Set(["c", "d"]))).toEqual(["c"]);
  });

  it("returns nothing when no live operator was a ghost", () => {
    expect(materializedOpIds(["a"], new Set(["c"]))).toEqual([]);
  });
});

describe("leavingItems", () => {
  const prev = [{ id: "g1" }, { id: "g2" }, { id: "g3" }];
  const idOf = (x: { id: string }) => x.id;

  it("keeps items that vanished and did not become live", () => {
    const out = leavingItems(prev, idOf, new Set(["g3"]), new Set());
    expect(out.map(idOf)).toEqual(["g1", "g2"]);
  });

  it("drops items that materialized (now live)", () => {
    const out = leavingItems(prev, idOf, new Set(), new Set(["g1"]));
    expect(out.map(idOf)).toEqual(["g2", "g3"]);
  });
});

describe("isComfortablyVisible", () => {
  const size = { width: 1000, height: 800 };
  const vp = { x: 0, y: 0, zoom: 1 };

  it("is true for an operator well inside the viewport", () => {
    expect(isComfortablyVisible({ x: 300, y: 300 }, vp, size)).toBe(true);
  });

  it("is false near or past the edge", () => {
    expect(isComfortablyVisible({ x: 950, y: 300 }, vp, size)).toBe(false);
    expect(isComfortablyVisible({ x: -200, y: 300 }, vp, size)).toBe(false);
  });

  it("accounts for pan and zoom", () => {
    // Flow (500, 200) at zoom 2 with pan x=-900 lands at screen (100, 400): inside the 96 px margin.
    expect(isComfortablyVisible({ x: 500, y: 200 }, { x: -900, y: 0, zoom: 2 }, size)).toBe(true);
    // Flow (100, 200) lands at screen x=-700: off the left edge.
    expect(isComfortablyVisible({ x: 100, y: 200 }, { x: -900, y: 0, zoom: 2 }, size)).toBe(false);
  });
});

describe("shouldFollow", () => {
  const base = {
    enabled: true,
    targetId: "c",
    followedId: null,
    comfortablyVisible: false,
    msSinceUserMove: Infinity,
  };

  it("follows a new target that is outside the view", () => {
    expect(shouldFollow(base)).toBe(true);
  });

  it("is off unless enabled", () => {
    expect(shouldFollow({ ...base, enabled: false })).toBe(false);
  });

  it("does nothing without a target or for a target it already followed", () => {
    expect(shouldFollow({ ...base, targetId: null })).toBe(false);
    expect(shouldFollow({ ...base, followedId: "c" })).toBe(false);
  });

  it("does nothing for a target already comfortably in view", () => {
    expect(shouldFollow({ ...base, comfortablyVisible: true })).toBe(false);
  });

  it("is skipped within FOLLOW_PAUSE_MS after the user moved the view", () => {
    expect(shouldFollow({ ...base, msSinceUserMove: 0 })).toBe(false);
    expect(shouldFollow({ ...base, msSinceUserMove: FOLLOW_PAUSE_MS - 1 })).toBe(false);
    expect(shouldFollow({ ...base, msSinceUserMove: FOLLOW_PAUSE_MS })).toBe(true);
  });
});

describe("prefersReducedMotion", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("is false when matchMedia is unavailable", () => {
    vi.stubGlobal("matchMedia", undefined);
    expect(prefersReducedMotion()).toBe(false);
  });

  it("reads the reduce query", () => {
    const mm = vi.fn((q: string) => ({ matches: q === "(prefers-reduced-motion: reduce)" }));
    vi.stubGlobal("matchMedia", mm);
    expect(prefersReducedMotion()).toBe(true);
    expect(mm).toHaveBeenCalledWith("(prefers-reduced-motion: reduce)");
  });
});

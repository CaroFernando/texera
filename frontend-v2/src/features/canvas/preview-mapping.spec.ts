import { describe, expect, it } from "vitest";
import {
  EMPTY_WORKFLOW_CONTENT,
  type Command,
  type OperatorLink,
  type OperatorPredicate,
  type WorkflowContent,
} from "@texera-v2/protocol";
import { NODE_BOX, LAYOUT_STEP } from "@texera-v2/protocol";
import {
  buildSuggestions,
  focusDiff,
  formatPreviewValue,
  graphToContent,
  propertyChanges,
  sortSuggestions,
  toPreviewEdge,
  type CanvasSuggestion,
  type SuggestionItem,
} from "./preview-mapping";

const overlapping = (p: { x: number; y: number }, q: { x: number; y: number }) =>
  Math.abs(p.x - q.x) < NODE_BOX.width && Math.abs(p.y - q.y) < NODE_BOX.height;

function op(id: string, props: Record<string, unknown> = {}): OperatorPredicate {
  return {
    operatorID: id,
    operatorType: "Filter",
    operatorVersion: "1",
    operatorProperties: props,
    inputPorts: [{ portID: "input-0" }],
    outputPorts: [{ portID: "output-0" }],
    showAdvanced: false,
  };
}

function link(id: string, from: string, to: string): OperatorLink {
  return {
    linkID: id,
    source: { operatorID: from, portID: "output-0" },
    target: { operatorID: to, portID: "input-0" },
  };
}

function workflow(): WorkflowContent {
  return {
    ...structuredClone(EMPTY_WORKFLOW_CONTENT),
    operators: [op("a", { column: "name", limit: 10 }), op("b")],
    operatorPositions: { a: { x: 0, y: 0 }, b: { x: 200, y: 0 } },
    links: [link("l1", "a", "b")],
  };
}

function proposal(id: string, commands: Command[], over: Partial<CanvasSuggestion> = {}): CanvasSuggestion {
  return {
    id,
    kind: "proposal",
    number: 1,
    agentName: "Texera",
    originLabel: null,
    commands,
    createdAt: "2026-12-07T10:00:00Z",
    ...over,
  };
}

describe("formatPreviewValue", () => {
  it("stringifies values and marks missing ones", () => {
    expect(formatPreviewValue("name")).toBe('"name"');
    expect(formatPreviewValue(10)).toBe("10");
    expect(formatPreviewValue(undefined)).toBe("unset");
  });

  it("truncates long values with an ellipsis", () => {
    const out = formatPreviewValue("x".repeat(200), 20);
    expect(out).toHaveLength(20);
    expect(out.endsWith("…")).toBe(true);
  });
});

describe("focusDiff", () => {
  it("returns short values unchanged", () => {
    expect(focusDiff('"name"', '"age"')).toEqual(['"name"', '"age"']);
    expect(focusDiff("x".repeat(24), "y")).toEqual(["x".repeat(24), "y"]);
  });

  it("trims the common prefix and suffix, keeping a little context, so the differing part shows", () => {
    const a = '[{"attribute":"attendance","sortPreference":"DESC"}]';
    const b = '[{"attribute":"attendance","sortPreference":"ASC"}]';
    const [sa, sb] = focusDiff(a, b);
    expect(sa.startsWith("…")).toBe(true);
    expect(sb.startsWith("…")).toBe(true);
    expect(sa).toContain("DESC");
    expect(sb).toContain("ASC");
    expect(sa).not.toContain("attendance");
    expect(sa.endsWith('"}]')).toBe(true);
    expect(sb.endsWith('"}]')).toBe(true);
    expect(sa.length).toBeLessThanOrEqual(24);
    expect(sb.length).toBeLessThanOrEqual(24);
  });

  it("shows the differing part of two values that share a long prefix and suffix", () => {
    const a = `${"p".repeat(40)}MIDDLE_A${"s".repeat(40)}`;
    const b = `${"p".repeat(40)}MIDDLE_B${"s".repeat(40)}`;
    const [sa, sb] = focusDiff(a, b);
    // Six characters of context on each side of the differing "MIDDLE_A" / "MIDDLE_B" region.
    expect(sa).toBe(`…IDDLE_A${"s".repeat(6)}…`);
    expect(sb).toBe(`…IDDLE_B${"s".repeat(6)}…`);
  });

  it("handles one side empty or unset", () => {
    const [empty, long] = focusDiff("", "x".repeat(40));
    expect(empty).toBe("");
    expect(long.length).toBeLessThanOrEqual(24);
    expect(long.startsWith("xxx")).toBe(true);
    const [unset, value] = focusDiff("unset", '"a long string value that does not fit"');
    expect(unset).toBe("unset");
    expect(value.length).toBeLessThanOrEqual(24);
  });

  it("with only a common prefix, shows the tail that differs", () => {
    const [sa, sb] = focusDiff("A".repeat(30) + "X", "A".repeat(30) + "Y");
    expect(sa).toBe("…AAAAAAX");
    expect(sb).toBe("…AAAAAAY");
  });

  it("truncates a very long differing middle and never exceeds the max", () => {
    const [sa, sb] = focusDiff("A".repeat(200), "B".repeat(200));
    expect(sa).toBe("A".repeat(23) + "…");
    expect(sb).toBe("B".repeat(23) + "…");
    const [ma, mb] = focusDiff(
      `${"x".repeat(100)}${"A".repeat(80)}${"y".repeat(100)}`,
      `${"x".repeat(100)}${"B".repeat(80)}${"y".repeat(100)}`,
    );
    expect(ma.length).toBeLessThanOrEqual(24);
    expect(mb.length).toBeLessThanOrEqual(24);
    expect(ma).toContain("A");
    expect(mb).toContain("B");
  });

  it("keeps the differing part visible when the window is clipped", () => {
    const a = `${"p".repeat(60)}DIFFERENT_TAIL_VALUE_A`;
    const b = `${"p".repeat(60)}DIFFERENT_TAIL_VALUE_B`;
    const [sa, sb] = focusDiff(a, b);
    expect(sa.length).toBeLessThanOrEqual(24);
    expect(sb.length).toBeLessThanOrEqual(24);
    // The window reaches the end of the value, so the last (differing) character stays visible.
    expect(sa.endsWith("A")).toBe(true);
    expect(sb.endsWith("B")).toBe(true);
  });
});

describe("propertyChanges", () => {
  it("lists changed properties, the name and the disabled flag only", () => {
    const before = op("a", { column: "name", limit: 10 });
    const after = { ...op("a", { column: "age", limit: 10 }), isDisabled: true, customDisplayName: "Ages" };
    expect(propertyChanges(before, after)).toEqual([
      { label: "Name", before: "unset", after: '"Ages"', beforeShort: "unset", afterShort: '"Ages"' },
      { label: "Disabled", before: "false", after: "true", beforeShort: "false", afterShort: "true" },
      { label: "column", before: '"name"', after: '"age"', beforeShort: '"name"', afterShort: '"age"' },
    ]);
  });

  it("reports nothing when nothing changed", () => {
    expect(propertyChanges(op("a", { x: 1 }), op("a", { x: 1 }))).toEqual([]);
  });
});

describe("buildSuggestions", () => {
  it("marks added operators and links as ghosts, tagged with the proposal and its rationale", () => {
    const plan = buildSuggestions(workflow(), [
      proposal("p1", [
        { id: "c1", op: "addOperator", operator: op("c"), position: { x: 400, y: 0 }, rationale: "Count the rows" },
        { id: "c2", op: "addLink", link: link("l2", "b", "c"), rationale: "Feed the count" },
      ]),
    ]);
    expect(plan.operators.c).toMatchObject({
      kind: "added",
      rationales: ["Count the rows"],
      changes: [],
      suggestionId: "p1",
      draft: false,
      tag: "#1",
      agentName: "Texera",
      originLabel: null,
      moreCount: 0,
    });
    expect(plan.links.l2).toMatchObject({ kind: "added", rationales: ["Feed the count"], suggestionId: "p1" });
    expect(plan.ghostOperators.map(g => g.operator.operatorID)).toEqual(["c"]);
    expect(plan.ghostLinks.map(l => l.linkID)).toEqual(["l2"]);
    // Placed one step right of "b", its upstream (layoutAddedOperators), not at the drafted x=400.
    expect(plan.ghostOperators[0].position).toEqual({ x: 460, y: 0 });
  });

  it("places an added operator that lands on an existing one at a free spot", () => {
    const plan = buildSuggestions(workflow(), [
      proposal("p1", [
        { id: "c1", op: "addOperator", operator: op("c"), position: { x: 0, y: 0 }, rationale: "Count" },
      ]),
    ]);
    const spot = plan.ghostOperators[0].position;
    expect(overlapping(spot, { x: 0, y: 0 })).toBe(false);
    expect(overlapping(spot, { x: 200, y: 0 })).toBe(false);
  });

  it("places an operator chained to an upstream one to the right of it", () => {
    const plan = buildSuggestions(workflow(), [
      proposal("p1", [
        { id: "c1", op: "addOperator", operator: op("x"), position: { x: 0, y: 0 }, rationale: "" },
        { id: "c2", op: "addOperator", operator: op("y"), position: { x: 0, y: 0 }, rationale: "" },
        { id: "c3", op: "addLink", link: link("lx", "b", "x"), rationale: "" },
        { id: "c4", op: "addLink", link: link("ly", "x", "y"), rationale: "" },
      ]),
    ]);
    const pos = Object.fromEntries(plan.ghostOperators.map(g => [g.operator.operatorID, g.position]));
    expect(pos.x.x).toBe(200 + LAYOUT_STEP.x);
    expect(pos.x.y).toBe(0);
    expect(pos.y.x).toBe(pos.x.x + LAYOUT_STEP.x);
    expect(overlapping(pos.x, pos.y)).toBe(false);
  });

  it("keeps several proposals' ghosts clear of the canvas and of each other", () => {
    const plan = buildSuggestions(workflow(), [
      proposal("p1", [{ id: "c1", op: "addOperator", operator: op("c"), position: { x: 0, y: 0 }, rationale: "" }], {
        createdAt: "2026-12-07T10:00:00Z",
      }),
      proposal("p2", [{ id: "c2", op: "addOperator", operator: op("d"), position: { x: 0, y: 0 }, rationale: "" }], {
        createdAt: "2026-12-07T10:01:00Z",
      }),
      proposal("p3", [{ id: "c3", op: "addOperator", operator: op("e"), position: { x: 0, y: 0 }, rationale: "" }], {
        createdAt: "2026-12-07T10:02:00Z",
      }),
    ]);
    const spots = plan.ghostOperators.map(g => g.position);
    expect(spots).toHaveLength(3);
    const existing = [
      { x: 0, y: 0 },
      { x: 200, y: 0 },
    ];
    for (const s of spots) {
      for (const e of existing) expect(overlapping(s, e)).toBe(false);
    }
    for (let i = 0; i < spots.length; i++) {
      for (let j = i + 1; j < spots.length; j++) expect(overlapping(spots[i], spots[j])).toBe(false);
    }
  });

  it("applies each suggestion to the live graph on its own, not stacked", () => {
    const plan = buildSuggestions(workflow(), [
      proposal("p1", [{ id: "c1", op: "setProperties", operatorId: "a", set: { column: "age" }, rationale: "" }], {
        createdAt: "2026-12-07T10:00:00Z",
      }),
      proposal("p2", [{ id: "c2", op: "setProperties", operatorId: "a", set: { limit: 5 }, rationale: "" }], {
        createdAt: "2026-12-07T10:01:00Z",
      }),
    ]);
    // p2 is newer and wins on "a"; its diff is against the live graph, so "column" is not in it.
    expect(plan.operators.a.suggestionId).toBe("p2");
    expect(plan.operators.a.changes).toEqual([
      { label: "limit", before: "10", after: "5", beforeShort: "10", afterShort: "5" },
    ]);
  });

  it("marks modified operators with the property diff", () => {
    const plan = buildSuggestions(workflow(), [
      proposal("p1", [
        { id: "c1", op: "setProperties", operatorId: "a", set: { column: "age" }, rationale: "Use age" },
      ]),
    ]);
    expect(plan.operators.a.kind).toBe("modified");
    expect(plan.operators.a.rationales).toEqual(["Use age"]);
    expect(plan.operators.a.changes).toEqual([
      { label: "column", before: '"name"', after: '"age"', beforeShort: '"name"', afterShort: '"age"' },
    ]);
    expect(plan.ghostOperators).toEqual([]);
  });

  it("marks renamed and disabled operators as modified", () => {
    const plan = buildSuggestions(workflow(), [
      proposal("p1", [
        { id: "c1", op: "renameOperator", operatorId: "a", displayName: "Names", rationale: "" },
        { id: "c2", op: "setDisabled", operatorId: "b", disabled: true, rationale: "Skip for now" },
      ]),
    ]);
    expect(plan.operators.a.changes).toEqual([
      { label: "Name", before: "unset", after: '"Names"', beforeShort: "unset", afterShort: '"Names"' },
    ]);
    expect(plan.operators.a.rationales).toEqual([]);
    expect(plan.operators.b.changes).toEqual([
      { label: "Disabled", before: "false", after: "true", beforeShort: "false", afterShort: "true" },
    ]);
    expect(plan.operators.b.rationales).toEqual(["Skip for now"]);
  });

  it("marks removed operators and the links that go with them", () => {
    const plan = buildSuggestions(workflow(), [
      proposal("p1", [{ id: "c1", op: "removeOperator", operatorId: "b", rationale: "Unused" }]),
    ]);
    expect(plan.operators.b).toMatchObject({
      kind: "removed",
      rationales: ["Unused"],
      changes: [],
      suggestionId: "p1",
    });
    expect(plan.links.l1).toMatchObject({ kind: "removed", rationales: ["Unused"], changes: [] });
  });

  it("marks removed links", () => {
    const plan = buildSuggestions(workflow(), [
      proposal("p1", [{ id: "c1", op: "removeLink", linkId: "l1", rationale: "Not needed" }]),
    ]);
    expect(plan.links.l1).toMatchObject({ kind: "removed", rationales: ["Not needed"] });
    expect(plan.operators.a).toBeUndefined();
  });

  it("does not show annotate commands as structural changes", () => {
    const plan = buildSuggestions(workflow(), [
      proposal("p1", [{ id: "c1", op: "annotate", operatorId: "a", text: "Check", rationale: "x" }]),
    ]);
    expect(plan.operators).toEqual({});
    expect(plan.links).toEqual({});
  });

  it("newest wins on an item two suggestions touch, and counts the older ones", () => {
    const plan = buildSuggestions(workflow(), [
      proposal("p2", [{ id: "c2", op: "setProperties", operatorId: "a", set: { limit: 6 }, rationale: "Six" }], {
        number: 2,
        createdAt: "2026-12-07T10:02:00Z",
      }),
      proposal("p1", [{ id: "c1", op: "setProperties", operatorId: "a", set: { limit: 5 }, rationale: "Five" }], {
        number: 1,
        createdAt: "2026-12-07T10:01:00Z",
      }),
      proposal("p0", [{ id: "c0", op: "setProperties", operatorId: "a", set: { limit: 4 }, rationale: "Four" }], {
        number: 0,
        createdAt: "2026-12-07T10:00:00Z",
      }),
    ]);
    expect(plan.operators.a.suggestionId).toBe("p2");
    expect(plan.operators.a.tag).toBe("#2");
    expect(plan.operators.a.moreCount).toBe(2);
    expect(plan.operators.a.rationales).toEqual(["Six"]);
    expect(plan.operators.a.changes).toEqual([
      { label: "limit", before: "10", after: "6", beforeShort: "10", afterShort: "6" },
    ]);
  });

  it("tags a live draft as drafting…, with no number, and marks it as a draft", () => {
    const plan = buildSuggestions(workflow(), [
      proposal("t1", [{ id: "c1", op: "addOperator", operator: op("c"), position: { x: 0, y: 0 }, rationale: "" }], {
        kind: "draft",
        number: null,
      }),
    ]);
    expect(plan.operators.c).toMatchObject({ draft: true, tag: "drafting…", suggestionId: "t1", moreCount: 0 });
  });

  it("carries the origin label of a private-chat proposal", () => {
    const plan = buildSuggestions(workflow(), [
      proposal("p1", [{ id: "c1", op: "setProperties", operatorId: "a", set: { limit: 5 }, rationale: "" }], {
        originLabel: "from Ana's private chat",
      }),
    ]);
    expect(plan.operators.a.originLabel).toBe("from Ana's private chat");
  });

  it("reports a failing command while the rest of its suggestion still shows", () => {
    const plan = buildSuggestions(workflow(), [
      proposal("p1", [
        { id: "c1", op: "setProperties", operatorId: "missing", set: {}, rationale: "Nope" },
        { id: "c2", op: "addOperator", operator: op("c"), position: { x: 400, y: 0 }, rationale: "Count" },
      ]),
    ]);
    expect(plan.errors).toEqual([{ suggestionId: "p1", commandId: "c1", message: "operator missing does not exist" }]);
    expect(plan.ghostOperators.map(g => g.operator.operatorID)).toEqual(["c"]);
  });

  it("deduplicates rationales within one suggestion", () => {
    const plan = buildSuggestions(workflow(), [
      proposal("p1", [
        { id: "c1", op: "setProperties", operatorId: "a", set: { limit: 5 }, rationale: "Smaller" },
        { id: "c2", op: "setProperties", operatorId: "a", set: { limit: 6 }, rationale: "Smaller" },
      ]),
    ]);
    expect(plan.operators.a.rationales).toEqual(["Smaller"]);
  });

  it("records the operators and links each suggestion touches, ghosts included", () => {
    const plan = buildSuggestions(workflow(), [
      proposal("p1", [
        { id: "c1", op: "addOperator", operator: op("c"), position: { x: 400, y: 0 }, rationale: "" },
        { id: "c2", op: "addLink", link: link("l2", "b", "c"), rationale: "" },
        { id: "c3", op: "removeLink", linkId: "l1", rationale: "" },
      ]),
    ]);
    expect(plan.touched.p1.operatorIds.sort()).toEqual(["c"]);
    expect(plan.touched.p1.linkIds.sort()).toEqual(["l1", "l2"]);
  });

  it("never mutates the input content", () => {
    const before = workflow();
    const snapshot = JSON.stringify(before);
    buildSuggestions(before, [proposal("p1", [{ id: "c1", op: "removeOperator", operatorId: "a", rationale: "" }])]);
    expect(JSON.stringify(before)).toBe(snapshot);
  });

  it("returns an empty plan for an empty list", () => {
    const plan = buildSuggestions(workflow(), []);
    expect(plan.operators).toEqual({});
    expect(plan.links).toEqual({});
    expect(plan.ghostOperators).toEqual([]);
    expect(plan.ghostLinks).toEqual([]);
    expect(plan.errors).toEqual([]);
    expect(plan.touched).toEqual({});
  });
});

describe("sortSuggestions", () => {
  it("orders oldest first, with proposals before drafts on a tie", () => {
    const sorted = sortSuggestions([
      proposal("d", [], { kind: "draft", number: null, createdAt: "2026-12-07T10:00:00Z" }),
      proposal("p2", [], { createdAt: "2026-12-07T10:05:00Z" }),
      proposal("p1", [], { createdAt: "2026-12-07T10:00:00Z" }),
    ]);
    expect(sorted.map(s => s.id)).toEqual(["p1", "d", "p2"]);
  });
});

describe("graphToContent", () => {
  it("maps the live graph onto the protocol content shape", () => {
    const content = graphToContent({
      operators: [op("a")],
      links: [],
      positions: { a: { x: 1, y: 2 } },
    });
    expect(content.operatorPositions).toEqual({ a: { x: 1, y: 2 } });
    expect(content.operators.map(o => o.operatorID)).toEqual(["a"]);
    expect(content.commentBoxes).toEqual([]);
  });
});

describe("toPreviewEdge reason label", () => {
  const link: OperatorLink = {
    linkID: "l1",
    source: { operatorID: "a", portID: "output-0" },
    target: { operatorID: "b", portID: "input-0" },
  };
  const item = (rationales: string[]): SuggestionItem => ({
    kind: "added",
    rationales,
    changes: [],
    suggestionId: "p1",
    draft: false,
    tag: "#1",
    agentName: "Texera",
    originLabel: null,
    moreCount: 0,
  });

  it("shows the link's own reasoning", () => {
    expect(toPreviewEdge(link, item(["Feed the filter"]), { dimmed: false }).data?.reason).toBe("Feed the filter");
  });

  it("drops reasoning an end operator already shows", () => {
    const edge = toPreviewEdge(link, item(["Add a filter", "Feed it"]), {
      dimmed: false,
      endpointRationales: ["Add a filter"],
    });
    expect(edge.data?.reason).toBe("Feed it");
    expect(
      toPreviewEdge(link, item(["Add a filter"]), { dimmed: false, endpointRationales: ["Add a filter"] }).data?.reason,
    ).toBeNull();
  });

  it("has no label without reasoning or while leaving", () => {
    expect(toPreviewEdge(link, item([]), { dimmed: false }).data?.reason).toBeNull();
    expect(toPreviewEdge(link, item(["x"]), { dimmed: false, motion: "leave" }).data?.reason).toBeNull();
  });
});

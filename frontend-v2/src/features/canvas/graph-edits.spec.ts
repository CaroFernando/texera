import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { addLink, addOperator, type OperatorPredicate } from "@texera-v2/protocol";
import { deleteSelection, linkLockedBy } from "./graph-edits";

const origin = { name: "lock-test" };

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

/** a -> b -> c */
function chain(): Y.Doc {
  const doc = new Y.Doc();
  addOperator(doc, op("a"), { x: 0, y: 0 }, origin);
  addOperator(doc, op("b"), { x: 200, y: 0 }, origin);
  addOperator(doc, op("c"), { x: 400, y: 0 }, origin);
  addLink(
    doc,
    { linkID: "ab", source: { operatorID: "a", portID: "output-0" }, target: { operatorID: "b", portID: "input-0" } },
    origin,
  );
  addLink(
    doc,
    { linkID: "bc", source: { operatorID: "b", portID: "output-0" }, target: { operatorID: "c", portID: "input-0" } },
    origin,
  );
  return doc;
}

const ids = (doc: Y.Doc) => [...doc.getMap("operatorIDMap").keys()].sort();
const linkIds = (doc: Y.Doc) => [...doc.getMap("operatorLinkMap").keys()].sort();

describe("linkLockedBy", () => {
  it("is true when either end is locked", () => {
    const locked = new Set(["b"]);
    expect(linkLockedBy(locked, { source: "a", target: "b" })).toBe(true);
    expect(linkLockedBy(locked, { source: "b", target: "c" })).toBe(true);
    expect(linkLockedBy(locked, { source: "a", target: "c" })).toBe(false);
  });
});

describe("deleteSelection with locks", () => {
  it("does not delete a locked operator and reports it as blocked", () => {
    const doc = chain();
    const done = deleteSelection(doc, ["b"], [], origin, new Set(["b"]));
    expect(done.operatorIds).toEqual([]);
    expect(done.blocked).toEqual(["b"]);
    expect(ids(doc)).toEqual(["a", "b", "c"]);
    expect(linkIds(doc)).toEqual(["ab", "bc"]);
  });

  it("keeps an unlocked operator that has a link to a locked one, so that link survives", () => {
    const doc = chain();
    const done = deleteSelection(doc, ["a"], [], origin, new Set(["b"]));
    expect(done.blocked).toEqual(["a"]);
    expect(ids(doc)).toEqual(["a", "b", "c"]);
    expect(linkIds(doc)).toEqual(["ab", "bc"]);
  });

  it("does not remove a link with a locked end", () => {
    const doc = chain();
    const done = deleteSelection(doc, [], ["ab"], origin, new Set(["a"]));
    expect(done.linkIds).toEqual([]);
    expect(done.blocked).toEqual(["ab"]);
    expect(linkIds(doc)).toEqual(["ab", "bc"]);
  });

  it("still deletes unlocked operators and links that do not touch a lock", () => {
    const doc = chain();
    const done = deleteSelection(doc, ["c"], [], origin, new Set(["a"]));
    expect(done.operatorIds).toEqual(["c"]);
    expect(ids(doc)).toEqual(["a", "b"]);
    expect(linkIds(doc)).toEqual(["ab"]);

    const doc2 = chain();
    const done2 = deleteSelection(doc2, [], ["bc"], origin, new Set(["a"]));
    expect(done2.linkIds).toEqual(["bc"]);
    expect(linkIds(doc2)).toEqual(["ab"]);
  });

  it("behaves as before when nothing is locked", () => {
    const doc = chain();
    const done = deleteSelection(doc, ["b"], [], origin);
    expect(done).toEqual({ operatorIds: ["b"], linkIds: [], blocked: [] });
    expect(ids(doc)).toEqual(["a", "c"]);
    expect(linkIds(doc)).toEqual([]);
  });
});

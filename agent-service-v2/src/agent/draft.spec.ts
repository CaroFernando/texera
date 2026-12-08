import { describe, expect, it } from "vitest";
import type { Command } from "@texera-v2/protocol";
import { Draft } from "./draft";
import { operator, workflow } from "./fixtures";

const annotate = (id: string, operatorId: string): Command =>
  ({ id, op: "annotate", operatorId, text: "note", rationale: "why" }) as Command;
const rename = (id: string, operatorId: string, displayName: string): Command =>
  ({ id, op: "renameOperator", operatorId, displayName, rationale: "rename" }) as Command;

describe("Draft", () => {
  it("accepts a valid command and shows it in the view", () => {
    const draft = new Draft(workflow([operator("op-1")]));
    expect(draft.add(rename("c1", "op-1", "Big rows"))).toEqual({ ok: true });
    expect(draft.view().operators[0].customDisplayName).toBe("Big rows");
    expect(draft.commands.map(c => c.id)).toEqual(["c1"]);
    expect(draft.isEmpty()).toBe(false);
  });

  it("rejects an invalid command with a clear error and keeps the draft unchanged", () => {
    const draft = new Draft(workflow([operator("op-1")]));
    const result = draft.add(rename("c1", "ghost", "x"));
    expect(result).toEqual({ ok: false, error: "operator ghost does not exist" });
    expect(draft.commands).toHaveLength(0);
    expect(draft.isEmpty()).toBe(true);
  });

  it("validates each command against the draft so far, not only the live workflow", () => {
    const draft = new Draft(workflow([operator("op-1")]));
    expect(draft.add(annotate("c1", "op-1")).ok).toBe(true);
    expect(draft.check({ id: "c2", op: "removeOperator", operatorId: "op-1", rationale: "x" } as Command)).toBeNull();
    draft.add({ id: "c2", op: "removeOperator", operatorId: "op-1", rationale: "x" } as Command);
    expect(draft.add(annotate("c3", "op-1")).ok).toBe(false);
  });

  it("reports the entities the draft adds or changes, and keeps the base content untouched", () => {
    const base = workflow([operator("op-1"), operator("op-2")]);
    const draft = new Draft(base);
    draft.add(rename("c1", "op-1", "Renamed"));
    expect([...draft.proposedIds()]).toEqual(["op-1"]);
    expect(draft.base.operators[0].customDisplayName).toBe("Filter");
    expect(base.operators[0].customDisplayName).toBe("Filter");
  });

  it("calls onChange after each accepted command, with the commands so far, and not for a rejected one", () => {
    const seen: number[] = [];
    const draft = new Draft(workflow([operator("op-1")]), { onChange: commands => seen.push(commands.length) });
    draft.add(rename("c1", "op-1", "Big rows"));
    expect(draft.add(rename("c2", "ghost", "x")).ok).toBe(false);
    draft.add(annotate("c3", "op-1"));
    expect(seen).toEqual([1, 2]);
  });
});

import { describe, expect, it } from "vitest";
import type { Command } from "@texera-v2/protocol";
import { commandOperatorIds, describeCommand, describeCommands, relativeTime } from "./proposal-format";
import { operator, operatorName } from "./proposal-fixtures";

const link = (linkID: string, source: string, target: string) =>
  ({ linkID, source: { operatorID: source, portID: "out" }, target: { operatorID: target, portID: "in" } }) as const;

describe("describeCommand", () => {
  it("describes adding an operator by its custom name, then its type name, then its type", () => {
    const add = (customDisplayName?: string): Command => ({
      id: "a",
      op: "addOperator",
      operator: operator("op-sort", "Sort", customDisplayName),
      position: { x: 0, y: 0 },
      rationale: "",
    });
    expect(describeCommand(add(), operatorName, t => `${t} (type)`)).toBe("Add Sort (type)");
    expect(describeCommand(add("By age"), operatorName, t => `${t} (type)`)).toBe("Add By age");
    expect(describeCommand(add(), operatorName)).toBe("Add Sort");
  });

  it("describes adding an operator after the one it is linked from", () => {
    expect(
      describeCommand(
        { id: "a", op: "addOperator", operator: operator("op-sort", "Sort"), position: { x: 0, y: 0 }, rationale: "" },
        operatorName,
        undefined,
        "Filter",
      ),
    ).toBe("Add Sort after Filter");
  });

  it("describes removing an operator", () => {
    expect(
      describeCommand({ id: "r", op: "removeOperator", operatorId: "op-filter", rationale: "" }, operatorName),
    ).toBe("Remove Filter");
  });

  it("lists the changed property keys, including unset ones", () => {
    expect(
      describeCommand(
        {
          id: "s",
          op: "setProperties",
          operatorId: "op-filter",
          set: { predicates: [] },
          unset: ["limit"],
          rationale: "",
        },
        operatorName,
      ),
    ).toBe("Change Filter: predicates, limit");
    expect(
      describeCommand({ id: "s", op: "setProperties", operatorId: "op-filter", set: {}, rationale: "" }, operatorName),
    ).toBe("Change Filter");
  });

  it("describes a rename with curly quotes", () => {
    expect(
      describeCommand(
        { id: "n", op: "renameOperator", operatorId: "op-csv", displayName: "Students", rationale: "" },
        operatorName,
      ),
    ).toBe("Rename CSV File Scan to “Students”");
  });

  it("describes a new link between two operators", () => {
    expect(
      describeCommand(
        { id: "l", op: "addLink", link: link("l1", "op-filter", "op-sort"), rationale: "" },
        operatorName,
      ),
    ).toBe("Link Filter → an operator");
  });

  it("describes unlinking without naming operators", () => {
    expect(describeCommand({ id: "u", op: "removeLink", linkId: "l1", rationale: "" }, operatorName)).toBe(
      "Unlink a connection",
    );
  });

  it("describes disabling and enabling", () => {
    expect(
      describeCommand(
        { id: "d", op: "setDisabled", operatorId: "op-filter", disabled: true, rationale: "" },
        operatorName,
      ),
    ).toBe("Disable Filter");
    expect(
      describeCommand(
        { id: "e", op: "setDisabled", operatorId: "op-filter", disabled: false, rationale: "" },
        operatorName,
      ),
    ).toBe("Enable Filter");
  });

  it("describes an annotation as a note", () => {
    expect(
      describeCommand({ id: "n", op: "annotate", operatorId: "op-filter", text: "why", rationale: "" }, operatorName),
    ).toBe("Note on Filter");
  });

  it("names an operator that no longer exists generically", () => {
    expect(describeCommand({ id: "r", op: "removeOperator", operatorId: "gone", rationale: "" }, operatorName)).toBe(
      "Remove an operator",
    );
  });
});

describe("describeCommands", () => {
  it("resolves operators added in the same batch and attaches the link source as 'after'", () => {
    const commands: Command[] = [
      { id: "a", op: "addOperator", operator: operator("op-sort", "Sort"), position: { x: 0, y: 0 }, rationale: "" },
      { id: "l", op: "addLink", link: link("l1", "op-filter", "op-sort"), rationale: "" },
    ];
    expect(describeCommands(commands, operatorName)).toEqual(["Add Sort after Filter", "Link Filter → Sort"]);
  });
});

describe("commandOperatorIds", () => {
  it("lists the operators each command touches", () => {
    expect(commandOperatorIds({ id: "l", op: "addLink", link: link("l1", "a", "b"), rationale: "" })).toEqual([
      "a",
      "b",
    ]);
    expect(commandOperatorIds({ id: "r", op: "removeLink", linkId: "l1", rationale: "" })).toEqual([]);
    expect(commandOperatorIds({ id: "s", op: "setDisabled", operatorId: "x", disabled: true, rationale: "" })).toEqual([
      "x",
    ]);
  });
});

describe("relativeTime", () => {
  const now = Date.parse("2026-12-07T10:00:00.000Z");
  it("uses just now, minutes, then hours", () => {
    expect(relativeTime("2026-12-07T09:59:40.000Z", now)).toBe("just now");
    expect(relativeTime("2026-12-07T09:55:00.000Z", now)).toBe("5 min ago");
    expect(relativeTime("2026-12-07T07:00:00.000Z", now)).toBe("3 h ago");
  });
});

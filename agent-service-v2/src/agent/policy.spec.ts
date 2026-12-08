import { describe, expect, it } from "vitest";
import { DEFAULT_AUTONOMY, type AutonomySettings, type Command } from "@texera-v2/protocol";
import { editMode, evaluate, isUdfOperator } from "./policy";

const settings = (over: Partial<AutonomySettings> = {}): AutonomySettings => ({ ...DEFAULT_AUTONOMY, ...over });
const add = (operatorType: string) =>
  ({
    id: "c",
    op: "addOperator",
    operator: { operatorType },
    position: { x: 0, y: 0 },
    rationale: "r",
  }) as unknown as Command;
const rename = { id: "c", op: "renameOperator", operatorId: "op-1", displayName: "x", rationale: "r" } as Command;

describe("policy evaluate", () => {
  it("recognizes UDF operators by catalog group first, and by type name as a fallback", () => {
    expect(isUdfOperator("PythonUDF")).toBe(true);
    expect(isUdfOperator("PythonUDFV2")).toBe(true);
    expect(isUdfOperator("Filter")).toBe(false);
    expect(isUdfOperator("Custom", "User-defined")).toBe(true);
    expect(isUdfOperator("Custom", "UDF operators")).toBe(true);
    expect(isUdfOperator("Custom", "Utility")).toBe(false);
  });

  it("applies the UDF rules to setProperties on an existing UDF too", () => {
    const set = {
      id: "c",
      op: "setProperties",
      operatorId: "u-1",
      set: { code: "x" },
      rationale: "r",
    } as unknown as Command;
    expect(evaluate(settings({ udf: "forbidden" }), { requesterCanWrite: true }, set, { isUdf: true })).toEqual({
      ok: false,
      error: "User-defined operators (UDFs) are forbidden in this workflow. Use a native operator instead.",
    });
    // Under prefer-native, editing an existing UDF needs no new reason.
    expect(evaluate(settings({ udf: "prefer-native" }), { requesterCanWrite: true }, set, { isUdf: true })).toEqual({
      ok: true,
    });
  });

  it("forbids Python UDFs when udf is forbidden", () => {
    const r = evaluate(settings({ udf: "forbidden" }), { requesterCanWrite: true }, add("PythonUDF"), {
      operatorType: "PythonUDF",
      whyNotNative: "needed",
    });
    expect(r).toEqual({
      ok: false,
      error: "User-defined operators (UDFs) are forbidden in this workflow. Use a native operator instead.",
    });
  });

  it("with prefer-native, a Python UDF needs a non-empty whyNotNative", () => {
    const missing = evaluate(settings({ udf: "prefer-native" }), { requesterCanWrite: true }, add("PythonUDF"), {
      operatorType: "PythonUDF",
    });
    expect(missing.ok).toBe(false);
    const blank = evaluate(settings({ udf: "prefer-native" }), { requesterCanWrite: true }, add("PythonUDF"), {
      operatorType: "PythonUDF",
      whyNotNative: "   ",
    });
    expect(blank.ok).toBe(false);
    const given = evaluate(settings({ udf: "prefer-native" }), { requesterCanWrite: true }, add("PythonUDF"), {
      operatorType: "PythonUDF",
      whyNotNative: "no native operator reads this format",
    });
    expect(given).toEqual({ ok: true });
  });

  it("allows Python UDFs when udf is allowed, and native operators always", () => {
    expect(
      evaluate(settings({ udf: "allowed" }), { requesterCanWrite: true }, add("PythonUDF"), {
        operatorType: "PythonUDF",
      }),
    ).toEqual({ ok: true });
    expect(evaluate(settings(), { requesterCanWrite: true }, add("Filter"), { operatorType: "Filter" })).toEqual({
      ok: true,
    });
  });

  it("rejects edits from read-only users unless the workflow lets them trigger edits", () => {
    const denied = evaluate(
      settings({ readOnlyUsersCanTrigger: { edit: false, run: false } }),
      { requesterCanWrite: false },
      rename,
    );
    expect(denied).toEqual({ ok: false, error: "Edits are not allowed for read-only users in this workflow." });
    expect(evaluate(settings(), { requesterCanWrite: false }, rename)).toEqual({ ok: true });
  });
});

describe("editMode", () => {
  it("uses the workflow setting for writers", () => {
    expect(editMode(settings({ edit: "propose" }), { requesterCanWrite: true })).toBe("propose");
    expect(editMode(settings({ edit: "auto" }), { requesterCanWrite: true })).toBe("auto");
  });

  it("forces read-only requesters to propose, or to no edits at all", () => {
    expect(editMode(settings({ edit: "auto" }), { requesterCanWrite: false })).toBe("propose");
    expect(
      editMode(settings({ readOnlyUsersCanTrigger: { edit: false, run: false } }), { requesterCanWrite: false }),
    ).toBe("none");
  });
});

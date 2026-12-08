import { describe, expect, it } from "vitest";
import { contentHash } from "./hash";
import { workflow, operator } from "./fixtures";

describe("contentHash", () => {
  it("is the same for equal content regardless of key order", () => {
    const a = workflow({ operators: [operator("op", { a: 1, b: 2 })] });
    const b = {
      settings: a.settings,
      commentBoxes: [],
      links: [],
      operatorPositions: {},
      operators: [{ ...operator("op"), operatorProperties: { b: 2, a: 1 } }],
    };
    expect(contentHash(a)).toBe(contentHash(b));
  });

  it("changes when a value changes", () => {
    const a = workflow({ operators: [operator("op", { a: 1 })] });
    const b = workflow({ operators: [operator("op", { a: 2 })] });
    expect(contentHash(a)).not.toBe(contentHash(b));
  });

  it("is a 64-character hex sha256", () => {
    expect(contentHash(workflow())).toMatch(/^[0-9a-f]{64}$/);
  });
});

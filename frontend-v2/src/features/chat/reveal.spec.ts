import { describe, expect, it } from "vitest";
import type { Part } from "@texera-v2/protocol";
import { nextRevealCount, revealParts, revealUnits } from "./reveal";

const text = (t: string): Part => ({ type: "text", text: t });
const op = (id: string): Part => ({ type: "operatorRef", operatorId: id, label: id });

describe("reveal helpers", () => {
  it("counts text characters and non-text parts as one unit each", () => {
    expect(revealUnits([text("abc"), op("f"), text("de")])).toBe(6);
  });

  it("cuts text and shows a chip once reached", () => {
    const parts = [text("Hello "), op("filter"), text("world")];
    expect(revealParts(parts, 3)).toEqual([text("Hel")]);
    expect(revealParts(parts, 6)).toEqual([text("Hello ")]);
    expect(revealParts(parts, 7)).toEqual([text("Hello "), op("filter")]);
    expect(revealParts(parts, 9)).toEqual([text("Hello "), op("filter"), text("wo")]);
    expect(revealParts(parts, 0)).toEqual([]);
  });

  it("does not split a surrogate pair", () => {
    expect(revealParts([text("a😀b")], 2)).toEqual([text("a")]);
  });

  it("closes about a sixth of the gap per frame, at least one unit, and stops at the total", () => {
    expect(nextRevealCount(0, 60)).toBe(10);
    expect(nextRevealCount(58, 60)).toBe(59);
    expect(nextRevealCount(59, 60)).toBe(60);
    expect(nextRevealCount(60, 60)).toBe(60);
    expect(nextRevealCount(70, 60)).toBe(60);
  });
});

import { describe, expect, it } from "vitest";
import type { Part } from "@texera-v2/protocol";
import { activeTrigger, buildParts, type ComposerToken } from "./composer-model";

const mention: ComposerToken = {
  display: "@Ana Ruiz",
  part: { type: "mention", target: { kind: "user", uid: 1, name: "Ana Ruiz" } },
};
const opFilter: ComposerToken = {
  display: "#Filter",
  part: { type: "operatorRef", operatorId: "op-1", label: "Filter" },
};
const opJoin: ComposerToken = {
  display: "#Join",
  part: { type: "operatorRef", operatorId: "op-2", label: "Join" },
};

describe("buildParts", () => {
  it("turns remembered mention and operator tokens into parts around plain text", () => {
    const parts = buildParts("Hi @Ana Ruiz, check #Filter please", [mention, opFilter]);
    expect(parts).toEqual<Part[]>([
      { type: "text", text: "Hi " },
      mention.part,
      { type: "text", text: ", check " },
      opFilter.part,
      { type: "text", text: " please" },
    ]);
  });

  it("treats tokens that were removed from the text as plain text", () => {
    expect(buildParts("hi there", [mention])).toEqual<Part[]>([{ type: "text", text: "hi there" }]);
  });

  it("treats text typed by hand that matches a token as plain text when the token was never picked", () => {
    expect(buildParts("@Ana Ruiz ok", [])).toEqual<Part[]>([{ type: "text", text: "@Ana Ruiz ok" }]);
  });

  it("handles adjacent tokens with no text between them", () => {
    expect(buildParts("#Filter#Join", [opFilter, opJoin])).toEqual<Part[]>([opFilter.part, opJoin.part]);
  });

  it("keeps unicode text intact", () => {
    const token: ComposerToken = {
      display: "@José",
      part: { type: "mention", target: { kind: "user", uid: 3, name: "José" } },
    };
    expect(buildParts("@José 😀 hola ñ", [token])).toEqual<Part[]>([token.part, { type: "text", text: " 😀 hola ñ" }]);
  });

  it("trims the outer whitespace of the whole message", () => {
    expect(buildParts("  hi  ", [])).toEqual<Part[]>([{ type: "text", text: "hi" }]);
  });

  it("returns no parts for empty or whitespace-only text", () => {
    expect(buildParts("", [])).toEqual([]);
    expect(buildParts("   \n ", [mention])).toEqual([]);
  });

  it("keeps newlines inside text", () => {
    expect(buildParts("a\nb", [])).toEqual<Part[]>([{ type: "text", text: "a\nb" }]);
  });
});

describe("activeTrigger", () => {
  it("finds an @ trigger at the caret", () => {
    expect(activeTrigger("@an", 3)).toEqual({ kind: "@", query: "an", start: 0 });
  });

  it("finds a trigger after a space with an empty query", () => {
    expect(activeTrigger("hi @", 4)).toEqual({ kind: "@", query: "", start: 3 });
  });

  it("finds a # trigger", () => {
    expect(activeTrigger("a #Fil", 6)).toEqual({ kind: "#", query: "Fil", start: 2 });
  });

  it("uses the caret position, not the end of the text", () => {
    expect(activeTrigger("@an more", 3)).toEqual({ kind: "@", query: "an", start: 0 });
    expect(activeTrigger("@an more", 1)).toEqual({ kind: "@", query: "", start: 0 });
  });

  it("ignores triggers inside words", () => {
    expect(activeTrigger("a@b", 3)).toBeNull();
    expect(activeTrigger("a#b", 3)).toBeNull();
  });

  it("closes once a space follows the query", () => {
    expect(activeTrigger("@an x", 5)).toBeNull();
  });

  it("returns null without a trigger", () => {
    expect(activeTrigger("hello", 5)).toBeNull();
    expect(activeTrigger("", 0)).toBeNull();
  });

  it("only matches a token that ends at a word boundary", () => {
    const ana: ComposerToken = {
      display: "@Ana",
      part: { type: "mention", target: { kind: "user", uid: 1, name: "Ana" } },
    };
    expect(buildParts("@Anabel hi", [ana])).toEqual<Part[]>([{ type: "text", text: "@Anabel hi" }]);
    expect(buildParts("@Ana, hi", [ana])).toEqual<Part[]>([ana.part, { type: "text", text: ", hi" }]);
    expect(buildParts("@Ana", [ana])).toEqual<Part[]>([ana.part]);
    expect(buildParts("@Ana!", [ana])).toEqual<Part[]>([ana.part, { type: "text", text: "!" }]);
  });
});

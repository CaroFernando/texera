import { describe, expect, it } from "vitest";
import type { OperatorSchema } from "@texera-v2/protocol";
import { validateValues, MAX_VALUE_ERRORS } from "./values";

const schema = (jsonSchema: Record<string, unknown>): OperatorSchema =>
  ({
    operatorType: `T${Math.random()}`,
    operatorVersion: "1",
    jsonSchema,
    additionalMetadata: { userFriendlyName: "T", operatorGroupName: "G", inputPorts: [], outputPorts: [] },
  }) as unknown as OperatorSchema;

describe("validateValues", () => {
  const typed = schema({
    type: "object",
    required: ["name"],
    properties: {
      name: { type: "string" },
      count: { type: "integer", minimum: 0 },
      mode: { enum: ["fast", "slow"] },
      nested: { type: "object", properties: { flag: { type: "boolean" } } },
    },
  });

  it("accepts valid values, and does not treat a missing required field as an error", () => {
    expect(validateValues(typed, { count: 3, mode: "fast" })).toEqual([]);
    expect(validateValues(typed, { name: "x", nested: { flag: true } })).toEqual([]);
  });

  it("reports invalid values in plain words, with the field name", () => {
    expect(validateValues(typed, { count: -1 })).toEqual(["count must be >= 0; got -1"]);
    expect(validateValues(typed, { mode: "medium" })).toEqual(['mode must be one of "fast", "slow"; got "medium"']);
    expect(validateValues(typed, { nested: { flag: "yes" } })).toEqual(['nested.flag must be boolean; got "yes"']);
  });

  it("reports at most three problems", () => {
    const many = schema({
      type: "object",
      properties: { a: { type: "number" }, b: { type: "number" }, c: { type: "number" }, d: { type: "number" } },
    });
    const errors = validateValues(many, { a: "x", b: "x", c: "x", d: "x" });
    expect(errors).toHaveLength(MAX_VALUE_ERRORS);
  });

  it("does not block edits when the schema cannot be compiled", () => {
    expect(validateValues(schema({ $schema: "https://example.invalid/unknown", type: 42 }), { a: 1 })).toEqual([]);
  });
});

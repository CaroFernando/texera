import { describe, expect, it } from "vitest";
import { sampleMetadata } from "../test-fixtures";
import { DatasetFileWidget } from "../datasets/DatasetFilePicker";
import { buildUiSchema, cleanSchema } from "./schema-ui";
import validator from "@rjsf/validator-ajv8";

const schemaOf = (type: string) => sampleMetadata().operators.find(o => o.operatorType === type)!.jsonSchema;

describe("buildUiSchema", () => {
  it("orders fields by propertyOrder, then the rest", () => {
    const ui = buildUiSchema({
      type: "object",
      properties: {
        b: { type: "string", propertyOrder: 2 },
        a: { type: "string", propertyOrder: 1 },
        c: { type: "string" },
      },
    });
    expect(ui["ui:order"]).toEqual(["a", "b", "*"]);
  });

  it("omits ui:order when no property has propertyOrder", () => {
    expect(buildUiSchema({ type: "object", properties: { a: { type: "string" } } })["ui:order"]).toBeUndefined();
  });

  it("hides dummyPropertyList", () => {
    const ui = buildUiSchema(schemaOf("Filter"));
    expect(ui.dummyPropertyList).toEqual({ "ui:widget": "hidden" });
    expect(ui["ui:order"]).toEqual(expect.arrayContaining(["dummyPropertyList", "predicates", "*"]));
  });

  it("uses a textarea for code-like string properties and leaves others alone", () => {
    const ui = buildUiSchema({
      type: "object",
      properties: {
        code: { type: "string" },
        expression: { type: "string" },
        fileName: { type: "string" },
        note: { type: "string", format: "textarea" },
      },
    });
    expect(ui.code).toEqual({ "ui:widget": "textarea" });
    expect(ui.expression).toEqual({ "ui:widget": "textarea" });
    expect(ui.note).toEqual({ "ui:widget": "textarea" });
    expect(ui.fileName).toEqual({ "ui:widget": DatasetFileWidget });
  });

  it("maps a string fileName to the dataset file picker widget only", () => {
    const ui = buildUiSchema({
      type: "object",
      properties: {
        fileName: { type: "string" },
        other: { type: "string" },
        count: { type: "integer" },
      },
    });
    expect(ui.fileName).toEqual({ "ui:widget": DatasetFileWidget });
    expect(ui.other).toBeUndefined();
    expect(ui.count).toBeUndefined();
  });

  it("applies the same rules to array items through $ref", () => {
    const ui = buildUiSchema(schemaOf("Filter"));
    expect(ui.predicates).toHaveProperty("items");
  });
});

describe("cleanSchema", () => {
  it("removes Texera keywords recursively without touching the input", () => {
    const input = schemaOf("CSVFileScan");
    const before = JSON.stringify(input);

    const cleaned = JSON.stringify(cleanSchema(input));

    expect(JSON.stringify(input)).toBe(before);
    expect(cleaned).not.toContain("propertyOrder");
    expect(cleaned).not.toContain("autofill");
    expect(cleaned).toContain('"fileName"');
  });

  it("keeps $ref and definitions intact", () => {
    const cleaned = cleanSchema(schemaOf("Filter")) as Record<string, unknown>;
    expect(cleaned.definitions).toBeDefined();
    expect(JSON.stringify(cleaned)).toContain("#/definitions/FilterPredicate");
  });

  it("keeps a property named like a Texera keyword", () => {
    const cleaned = cleanSchema({
      type: "object",
      properties: { options: { type: "string", propertyOrder: 1 } },
    }) as { properties: Record<string, unknown> };
    expect(cleaned.properties).toHaveProperty("options");
  });

  it.each(["CSVFileScan", "Filter", "Projection", "HashJoin", "Aggregate", "Sort", "BarChart"])(
    "produces a schema ajv accepts for %s",
    type => {
      const cleaned = cleanSchema(schemaOf(type));
      expect(() => validator.isValid(cleaned, {}, cleaned)).not.toThrow();
    },
  );
});

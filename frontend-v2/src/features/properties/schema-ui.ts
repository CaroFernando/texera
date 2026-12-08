import type { RJSFSchema, UiSchema } from "@rjsf/utils";
import { DatasetFileWidget } from "../datasets/DatasetFilePicker";

type Obj = Record<string, unknown>;

/** Texera-only keywords that ajv (strict mode) rejects, plus the Angular `$id`. */
const TEXERA_KEYWORDS = new Set(["propertyOrder", "autofill", "autofillAttributeOnly", "dependOn", "options", "$id"]);
/** Keys whose children are schema names, not keywords: never strip a child named like a keyword. */
const SCHEMA_MAPS = new Set(["properties", "definitions", "patternProperties"]);
/** Keys whose values are data, not schemas: copied as-is. */
const DATA_KEYWORDS = new Set(["default", "const", "enum", "examples"]);
/** Property names that hold long, multi-line text. */
const TEXTAREA_NAMES = new Set(["code", "query", "expression"]);
/** Property names the form never shows. */
const HIDDEN_NAMES = new Set(["dummyPropertyList"]);
/** Property name of a file path that is picked from datasets. */
const FILE_PATH_NAME = "fileName";

function isObj(v: unknown): v is Obj {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function cleanNode(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(cleanNode);
  if (!isObj(node)) return node;
  const out: Obj = {};
  for (const [key, value] of Object.entries(node)) {
    if (TEXERA_KEYWORDS.has(key)) continue;
    if (DATA_KEYWORDS.has(key)) out[key] = value;
    else if (SCHEMA_MAPS.has(key) && isObj(value)) {
      out[key] = Object.fromEntries(Object.entries(value).map(([name, sub]) => [name, cleanNode(sub)]));
    } else out[key] = cleanNode(value);
  }
  return out;
}

/**
 * The schema rjsf and ajv should see: Texera extensions removed, $ref/definitions untouched.
 * Pure: the input is not modified.
 */
export function cleanSchema(jsonSchema: Obj): RJSFSchema {
  return cleanNode(jsonSchema) as RJSFSchema;
}

function resolveRef(schema: unknown, root: Obj): unknown {
  if (!isObj(schema) || typeof schema.$ref !== "string") return schema;
  const match = /^#\/definitions\/(.+)$/.exec(schema.$ref);
  const defs = isObj(root.definitions) ? root.definitions : {};
  return match && match[1] ? defs[match[1]] : schema;
}

function orderOf(schema: unknown): number | undefined {
  return isObj(schema) && typeof schema.propertyOrder === "number" ? schema.propertyOrder : undefined;
}

/**
 * rjsf uiSchema derived from a Texera JSON schema: fields in `propertyOrder` (then the rest),
 * hidden placeholder lists, textarea for code-like properties, and the same rules applied to
 * array items and nested objects. Pure.
 */
export function buildUiSchema(jsonSchema: Obj, root: Obj = jsonSchema): UiSchema {
  const ui: Obj = {};
  const props = isObj(jsonSchema.properties) ? jsonSchema.properties : {};
  const names = Object.keys(props);

  const ordered = names
    .filter(n => orderOf(props[n]) !== undefined)
    .sort((a, b) => (orderOf(props[a]) ?? 0) - (orderOf(props[b]) ?? 0));
  if (ordered.length > 0) ui["ui:order"] = [...ordered, "*"];

  for (const name of names) {
    const raw = props[name];
    const prop = resolveRef(raw, root);
    if (HIDDEN_NAMES.has(name)) {
      ui[name] = { "ui:widget": "hidden" };
      continue;
    }
    if (!isObj(prop)) continue;

    if (name === FILE_PATH_NAME && prop.type === "string") {
      // The component itself, not a registry name: rjsf then needs no `widgets` prop on the Form.
      ui[name] = { "ui:widget": DatasetFileWidget };
      continue;
    }
    const isText = prop.type === "string" && (TEXTAREA_NAMES.has(name) || prop.format === "textarea");
    if (isText) {
      ui[name] = { "ui:widget": "textarea" };
      continue;
    }
    if (prop.type === "array" && isObj(prop.items)) {
      const items = resolveRef(prop.items, root);
      if (isObj(items) && isObj(items.properties)) ui[name] = { items: buildUiSchema(items, root) };
      continue;
    }
    if (isObj(prop.properties)) ui[name] = buildUiSchema(prop, root);
  }
  return ui as UiSchema;
}

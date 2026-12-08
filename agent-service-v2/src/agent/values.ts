import Ajv, { type ErrorObject } from "ajv";
import type { OperatorSchema } from "@texera-v2/protocol";

/** Plain-words problems reported at most, so a model can fix them in one retry. */
export const MAX_VALUE_ERRORS = 3;
const MAX_MESSAGE_CHARS = 200;

const ajv = new Ajv({ allErrors: true, strict: false, validateSchema: false, useDefaults: false, verbose: true });
const cache = new Map<string, ReturnType<typeof ajv.compile> | null>();

function validatorFor(schema: OperatorSchema) {
  const key = `${schema.operatorType}@${schema.operatorVersion}`;
  if (!cache.has(key)) {
    // Like operator-factory: drop "$id" so compiles never clash on duplicate ids.
    const { $id: _id, ...json } = schema.jsonSchema as Record<string, unknown>;
    void _id;
    try {
      cache.set(key, ajv.compile(json));
    } catch {
      // A schema ajv cannot compile is not enforced rather than blocking every edit.
      cache.set(key, null);
    }
  }
  return cache.get(key) ?? null;
}

const short = (v: unknown) => {
  const text = JSON.stringify(v) ?? String(v);
  return text.length > 80 ? `${text.slice(0, 79)}…` : text;
};

/** "/attributes/0/alias" under setting "attributes" → "attributes.0.alias", with array positions as "each item". */
function pathOf(key: string, instancePath: string): { path: string; eachItem: boolean } {
  // Validation runs on { [key]: value }, so the instance path already starts with the setting's name.
  const segments = instancePath.split("/").filter(Boolean);
  if (segments.length === 0) segments.push(key);
  const last = segments.at(-1);
  const eachItem = last !== undefined && /^\d+$/.test(last);
  const parts = eachItem ? segments.slice(0, -1) : segments;
  return { path: parts.join("."), eachItem };
}

/** The message for one ajv error, saying what to change and the expected shape. */
function describe(key: string, err: ErrorObject): string {
  const { path, eachItem } = pathOf(key, err.instancePath);
  const subject = eachItem ? `${path}: each item` : path;
  if (err.keyword === "required") {
    const missing = String(err.params.missingProperty);
    const spec = (
      err.parentSchema as { properties?: Record<string, { type?: string; description?: string }> } | undefined
    )?.properties?.[missing];
    const shape = [spec?.type, spec?.description].filter(Boolean).join(", ");
    return `${subject} needs ${missing}${shape ? ` (${shape})` : ""}; got ${short(err.data)}`;
  }
  if (err.keyword === "type") return `${subject} must be ${String(err.schema)}; got ${short(err.data)}`;
  if (err.keyword === "enum") {
    return `${subject} must be one of ${(err.schema as unknown[]).map(v => short(v)).join(", ")}; got ${short(err.data)}`;
  }
  if (err.keyword === "additionalProperties") {
    return `${subject} has no setting ${String(err.params.additionalProperty)}`;
  }
  return `${subject} ${err.message ?? "is not valid"}; got ${short(err.data)}`;
}

/**
 * Empty placeholder objects in arrays ({} as an attribute, say) carry no information and would fail the item schema.
 * They are removed, and the names of the settings they were removed from are returned for the tool output.
 */
export function dropPlaceholders(values: Record<string, unknown>): {
  values: Record<string, unknown>;
  dropped: string[];
} {
  const out: Record<string, unknown> = {};
  const dropped: string[] = [];
  for (const [key, value] of Object.entries(values)) {
    if (Array.isArray(value)) {
      const kept = value.filter(
        item => !(item && typeof item === "object" && !Array.isArray(item) && Object.keys(item).length === 0),
      );
      if (kept.length !== value.length) dropped.push(key);
      out[key] = kept;
    } else {
      out[key] = value;
    }
  }
  return { values: out, dropped };
}

/**
 * Checks the given setting values against the operator's JSON schema. Each value is checked on its own. Root-level
 * "required" errors are skipped (a value does not have to carry the other settings); nested ones are reported,
 * because an array item missing its key is exactly what a model gets wrong. At most three messages, in plain words.
 */
export function validateValues(schema: OperatorSchema, values: Record<string, unknown>): string[] {
  const validate = validatorFor(schema);
  if (!validate) return [];
  const messages: string[] = [];
  for (const [key, value] of Object.entries(values)) {
    validate({ [key]: value });
    for (const err of validate.errors ?? []) {
      if (err.keyword === "required" && err.instancePath === "") continue;
      messages.push(describe(key, err).slice(0, MAX_MESSAGE_CHARS));
      if (messages.length >= MAX_VALUE_ERRORS) return messages;
    }
  }
  return messages;
}

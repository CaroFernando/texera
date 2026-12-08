import Ajv from "ajv";
import type { OperatorSchema } from "@texera-v2/protocol";

/** Plain-words problems reported at most, so a model can fix them in one retry. */
export const MAX_VALUE_ERRORS = 3;

const ajv = new Ajv({ allErrors: true, strict: false, validateSchema: false, useDefaults: false });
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

/**
 * Checks the given setting values against the operator's JSON schema. Each value is checked on its own, so a
 * missing required field is not reported as a problem of the value. Returns plain-words messages, at most three.
 */
export function validateValues(schema: OperatorSchema, values: Record<string, unknown>): string[] {
  const validate = validatorFor(schema);
  if (!validate) return [];
  const messages: string[] = [];
  for (const [key, value] of Object.entries(values)) {
    validate({ [key]: value });
    for (const err of validate.errors ?? []) {
      if (err.keyword === "required") continue;
      const field = err.instancePath.replace(/^\//, "").replace(/\//g, ".") || key;
      messages.push(`${field} ${err.message ?? "is not valid"}`);
      if (messages.length >= MAX_VALUE_ERRORS) return messages;
    }
  }
  return messages;
}

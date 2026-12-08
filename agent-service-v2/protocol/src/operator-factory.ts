/** Builds new operators and links the way the Angular WorkflowUtilService does. */
import Ajv from "ajv";
import type { OperatorLink, OperatorPredicate, PortDescription } from "./graph";
import type { OperatorSchema } from "./metadata";

const ajv = new Ajv({ useDefaults: true, strict: false, validateSchema: false, allErrors: false });
const validators = new Map<string, ReturnType<typeof ajv.compile>>();

/** Default property values from the JSON schema (ajv useDefaults), as Angular does. */
export function defaultProperties(schema: OperatorSchema): Record<string, unknown> {
  const key = `${schema.operatorType}@${schema.operatorVersion}`;
  let validate = validators.get(key);
  if (!validate) {
    // Angular strips "$id"; ajv also chokes on duplicate ids across compiles, so drop it here too.
    const { $id: _id, ...json } = schema.jsonSchema as Record<string, unknown>;
    void _id;
    validate = ajv.compile(json);
    validators.set(key, validate);
  }
  const props: Record<string, unknown> = {};
  validate(props); // fills defaults in place; validity is irrelevant for a fresh operator
  return props;
}

/** `<type>-operator-<uuid>`, Texera's operator id format. */
export const newOperatorId = (operatorType: string, uuid: string) => `${operatorType}-operator-${uuid}`;

/** `link-<uuid>`. */
export const newLinkId = (uuid: string) => `link-${uuid}`;

export function newOperatorFromSchema(schema: OperatorSchema, uuid: string, displayName?: string): OperatorPredicate {
  const md = schema.additionalMetadata;
  const inputPorts: PortDescription[] = md.inputPorts.map((p, i) => ({
    portID: `input-${i}`,
    displayName: p.displayName ?? "",
    disallowMultiInputs: p.disallowMultiLinks ?? false,
    isDynamicPort: false,
    dependencies: p.dependencies ?? [],
  }));
  const outputPorts: PortDescription[] = md.outputPorts.map((p, i) => ({
    portID: `output-${i}`,
    displayName: p.displayName ?? "",
    disallowMultiInputs: false,
    isDynamicPort: false,
  }));
  return {
    operatorID: newOperatorId(schema.operatorType, uuid),
    operatorType: schema.operatorType,
    operatorVersion: schema.operatorVersion,
    operatorProperties: defaultProperties(schema),
    inputPorts,
    outputPorts,
    showAdvanced: false,
    isDisabled: false,
    customDisplayName: displayName ?? md.userFriendlyName,
    dynamicInputPorts: md.dynamicInputPorts ?? false,
    dynamicOutputPorts: md.dynamicOutputPorts ?? false,
  };
}

export function newLink(
  uuid: string,
  source: { operatorID: string; portID: string },
  target: { operatorID: string; portID: string },
): OperatorLink {
  return { linkID: newLinkId(uuid), source: { ...source }, target: { ...target } };
}

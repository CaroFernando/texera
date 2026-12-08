import { z } from "zod";

/** Port info as texera-web serves it in /api/resources/operator-metadata (extra fields pass through). */
const PortInfoSchema = z
  .object({
    displayName: z.string().optional(),
    disallowMultiLinks: z.boolean().optional(),
    dependencies: z.array(z.object({ id: z.number(), internal: z.boolean() })).optional(),
  })
  .passthrough();

export const OperatorSchemaSchema = z.object({
  operatorType: z.string(),
  operatorVersion: z.string(),
  /** A draft-07 JSON schema with Texera extensions (propertyOrder, autofill, dependOn, ...). */
  jsonSchema: z.record(z.string(), z.unknown()),
  additionalMetadata: z
    .object({
      userFriendlyName: z.string(),
      operatorGroupName: z.string(),
      operatorDescription: z.string().optional(),
      inputPorts: z.array(PortInfoSchema),
      outputPorts: z.array(PortInfoSchema),
      dynamicInputPorts: z.boolean().optional(),
      dynamicOutputPorts: z.boolean().optional(),
      supportReconfiguration: z.boolean().optional(),
      allowPortCustomization: z.boolean().optional(),
    })
    .passthrough(),
});
export type OperatorSchema = z.infer<typeof OperatorSchemaSchema>;

export interface GroupInfo {
  groupName: string;
  children?: GroupInfo[] | null;
}
const GroupInfoSchema: z.ZodType<GroupInfo> = z.lazy(() =>
  z.object({ groupName: z.string(), children: z.array(GroupInfoSchema).nullable().optional() }),
);

/** GET /api/resources/operator-metadata (texera-web) */
export const OperatorMetadataSchema = z.object({
  operators: z.array(OperatorSchemaSchema),
  groups: z.array(GroupInfoSchema),
});
export type OperatorMetadata = z.infer<typeof OperatorMetadataSchema>;

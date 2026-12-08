import { type OperatorMetadata, OperatorMetadataSchema } from "@texera-v2/protocol";
import { apiFetch } from "./client";

/** Operator catalog (operator schemas and the group tree) from texera-web. No auth needed. */
export function getOperatorMetadata(): Promise<OperatorMetadata> {
  return apiFetch<OperatorMetadata>("/api/resources/operator-metadata", { schema: OperatorMetadataSchema });
}

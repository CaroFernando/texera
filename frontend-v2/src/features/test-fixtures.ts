import { OperatorMetadataSchema, type OperatorMetadata } from "@texera-v2/protocol";
import rawMetadata from "../../../agent-service-v2/protocol/src/__fixtures__/operator-metadata.sample.json?raw";

/** Real texera-web operator metadata (7 operators), shared by the M1 specs. Test-only. */
export function sampleMetadata(): OperatorMetadata {
  return OperatorMetadataSchema.parse(JSON.parse(rawMetadata));
}

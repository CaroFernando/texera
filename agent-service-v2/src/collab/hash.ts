import { createHash } from "node:crypto";
import { canonicalJson, type WorkflowContent } from "@texera-v2/protocol";

/** sha256 (hex) of the canonical JSON of a workflow, so key order does not change the hash. */
export function contentHash(content: WorkflowContent): string {
  return createHash("sha256").update(canonicalJson(content)).digest("hex");
}

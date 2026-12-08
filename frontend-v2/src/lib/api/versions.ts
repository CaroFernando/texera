import type { WorkflowContent } from "@texera-v2/protocol";
import { z } from "zod";
import { ApiError } from "./client";
import { call } from "./agent-state";

/** One saved version of a workflow. `content` is the full workflow as a JSON string. */
export const VersionEntrySchema = z.object({
  vId: z.number().int(),
  creationTime: z.number(),
  content: z.string(),
  importance: z.boolean(),
});
export type VersionEntry = z.infer<typeof VersionEntrySchema>;

const VersionsSchema = z.array(VersionEntrySchema);
const WorkflowResponseSchema = z.object({ content: z.string() }).passthrough();
const WorkflowContentShape = z
  .object({
    operators: z.array(z.object({ operatorID: z.string() }).passthrough()),
    links: z.array(z.object({}).passthrough()),
  })
  .passthrough();

/** Saved versions of a workflow, newest first. */
export function listVersions(wid: number): Promise<VersionEntry[]> {
  return call(`/api/version/${wid}`, "GET", VersionsSchema);
}

/**
 * The workflow content at a version. The server returns the workflow with `content` as a JSON
 * string; a string that is not a workflow rejects with `invalid_content`.
 */
export async function getVersion(wid: number, vid: number): Promise<WorkflowContent> {
  const workflow = await call(`/api/version/${wid}/${vid}`, "GET", WorkflowResponseSchema);
  let parsed: unknown;
  try {
    parsed = JSON.parse(workflow.content);
  } catch {
    throw new ApiError(0, "Version content is not valid JSON", "invalid_content");
  }
  if (!WorkflowContentShape.safeParse(parsed).success) {
    throw new ApiError(0, "Version content is not a workflow", "invalid_content");
  }
  return parsed as WorkflowContent;
}

/** Makes `vid` the workflow's current content. */
export function restoreVersion(wid: number, vid: number): Promise<void> {
  return call(`/api/v2/workflows/${wid}/restore`, "POST", z.unknown(), { vid }).then(() => undefined);
}

/** Copies a version into a new workflow and returns the new workflow id. */
export function cloneVersion(vid: number, displayedVersionId: number = vid): Promise<number> {
  return call(`/api/version/clone/${vid}`, "POST", z.number().int(), { displayedVersionId });
}

import {
  AnnotationSchema,
  AutonomySettingsSchema,
  ProposalSchema,
  WorkflowAgentStateSchema,
  type Annotation,
  type AutonomySettings,
  type Proposal,
  type WorkflowAgentState,
} from "@texera-v2/protocol";
import { z } from "zod";
import { getToken, useSession } from "../session";
import { ApiError } from "./client";

/**
 * A 409 whose body the caller needs: a stale proposal on accept, or the conflicts on revert.
 * `body` is the parsed response body.
 */
export class AgentConflictError<T> extends ApiError {
  readonly body: T;

  constructor(message: string, body: T, code?: string) {
    super(409, message, code);
    this.name = "AgentConflictError";
    this.body = body;
  }
}

export interface AcceptResult {
  proposal: Proposal;
  warnings: string[];
}

export interface StaleProposalBody {
  proposal: Proposal;
}

export const RevertConflictSchema = z.object({
  message: z.string(),
  conflicts: z.array(z.object({ entityId: z.string(), label: z.string(), by: z.string().nullable() })),
});
export type RevertConflictBody = z.infer<typeof RevertConflictSchema>;

const AcceptResultSchema = z.object({ proposal: ProposalSchema, warnings: z.array(z.string()) });
const StaleProposalSchema = z.object({ proposal: ProposalSchema });
const ProposalResponseSchema = z.object({ proposal: ProposalSchema });
const AnnotationResponseSchema = z.object({ annotation: AnnotationSchema });

interface RawResponse {
  res: Response;
  data: unknown;
}

/** Same-origin request with the session token. Keeps the parsed body of error responses. */
async function send(path: string, method: string, body?: unknown): Promise<RawResponse> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  let res: Response;
  try {
    res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, "Could not reach the server", "network_error");
  }

  const text = await res.text();
  if (res.status === 401 && getToken() === token) {
    useSession.getState().signOut();
  }
  let data: unknown;
  if (text.length > 0) {
    try {
      data = JSON.parse(text);
    } catch {
      data = undefined;
    }
  }
  return { res, data };
}

function field(data: unknown, key: string): unknown {
  return typeof data === "object" && data !== null ? (data as Record<string, unknown>)[key] : undefined;
}

/** Error message from the agent-service envelope, a plain `message`, or the status. */
function errorMessage(res: Response, data: unknown): string {
  const envelope = field(field(data, "error"), "message");
  if (typeof envelope === "string" && envelope.length > 0) return envelope;
  const plain = field(data, "message");
  if (typeof plain === "string" && plain.length > 0) return plain;
  return res.statusText || `Request failed with status ${res.status}`;
}

function errorCode(data: unknown): string | undefined {
  const code = field(field(data, "error"), "code");
  return typeof code === "string" ? code : undefined;
}

function parseBody<T>(schema: z.ZodType<T>, data: unknown, path: string): T {
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    throw new ApiError(0, `Unexpected response from ${path}`, "invalid_response");
  }
  return parsed.data;
}

export async function call<T>(path: string, method: string, schema: z.ZodType<T>, body?: unknown): Promise<T> {
  const { res, data } = await send(path, method, body);
  if (!res.ok) throw new ApiError(res.status, errorMessage(res, data), errorCode(data));
  return parseBody(schema, data, path);
}

/** Like `call`, but a 409 whose body matches `conflict` becomes an AgentConflictError with that body. */
export async function callWithConflict<T, C>(
  path: string,
  method: string,
  schema: z.ZodType<T>,
  conflict: z.ZodType<C>,
  body?: unknown,
): Promise<T> {
  const { res, data } = await send(path, method, body);
  if (res.status === 409) {
    const parsed = conflict.safeParse(data);
    if (parsed.success) {
      throw new AgentConflictError<C>(errorMessage(res, data), parsed.data, errorCode(data));
    }
  }
  if (!res.ok) throw new ApiError(res.status, errorMessage(res, data), errorCode(data));
  return parseBody(schema, data, path);
}

/** Agent state of a workflow: proposals, locks, annotations and settings. */
export function getAgentState(wid: number): Promise<WorkflowAgentState> {
  return call(`/api/v2/workflows/${wid}/state`, "GET", WorkflowAgentStateSchema);
}

/** Applies a proposal. 409 means it is stale: the error carries the stale proposal as `body.proposal`. */
export function acceptProposal(proposalId: string): Promise<AcceptResult> {
  return callWithConflict(
    `/api/v2/proposals/${encodeURIComponent(proposalId)}/accept`,
    "POST",
    AcceptResultSchema,
    StaleProposalSchema,
  );
}

export function rejectProposal(proposalId: string): Promise<Proposal> {
  return call(`/api/v2/proposals/${encodeURIComponent(proposalId)}/reject`, "POST", ProposalResponseSchema).then(
    r => r.proposal,
  );
}

/** Reverts an applied proposal. 409 carries `body.conflicts`: the entities that changed since. */
export function revertProposal(proposalId: string): Promise<Proposal> {
  return callWithConflict(
    `/api/v2/proposals/${encodeURIComponent(proposalId)}/revert`,
    "POST",
    ProposalResponseSchema,
    RevertConflictSchema,
  ).then(r => r.proposal);
}

/** Renews the proposal's locks. */
export function keepProposal(proposalId: string): Promise<Proposal> {
  return call(`/api/v2/proposals/${encodeURIComponent(proposalId)}/keep`, "POST", ProposalResponseSchema).then(
    r => r.proposal,
  );
}

/** Releases an operator lock. A proposal holding it becomes stale. */
export async function breakLock(wid: number, operatorId: string): Promise<void> {
  const path = `/api/v2/workflows/${wid}/locks/${encodeURIComponent(operatorId)}/break`;
  const { res, data } = await send(path, "POST");
  if (!res.ok) throw new ApiError(res.status, errorMessage(res, data), errorCode(data));
}

export function resolveAnnotation(annotationId: string): Promise<Annotation> {
  return call(`/api/v2/annotations/${encodeURIComponent(annotationId)}/resolve`, "POST", AnnotationResponseSchema).then(
    r => r.annotation,
  );
}

/** Partial update of the workflow's autonomy settings (writers only). */
export function updateAgentSettings(wid: number, patch: Partial<AutonomySettings>): Promise<AutonomySettings> {
  return call(`/api/v2/workflows/${wid}/agent-settings`, "PUT", AutonomySettingsSchema, patch);
}

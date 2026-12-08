import type { LatestExecution, PortResult, ResultPage } from "@texera-v2/protocol";
import { z } from "zod";
import { ApiError, apiFetch } from "./client";

const LatestExecutionSchema = z.object({ eid: z.number().int() });

const PortResultSchema = z.object({
  operatorId: z.string(),
  portIndex: z.number().int(),
  outputMode: z.string().nullable().optional(),
  rowCount: z.number(),
});

const SchemaAttributeSchema = z.object({ attributeName: z.string(), attributeType: z.string() });

const ResultPageSchema = z.object({
  table: z.array(z.record(z.string(), z.unknown())),
  schema: z.array(SchemaAttributeSchema),
  rowCount: z.number(),
});

/**
 * The newest execution of a workflow (result-service, GET /api/results/workflows/:wid/latest-execution).
 * Resolves to null when the workflow has never run (404), so callers can tell "no results yet" from an error.
 */
export async function getLatestExecution(wid: number): Promise<LatestExecution | null> {
  try {
    return await apiFetch<LatestExecution>(`/api/results/workflows/${wid}/latest-execution`, {
      schema: LatestExecutionSchema,
    });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

/** Per-port row counts and output modes of an execution (GET /api/results/executions/:eid). */
export function getExecutionResults(eid: number): Promise<PortResult[]> {
  return apiFetch<PortResult[]>(`/api/results/executions/${eid}`, {
    schema: z.array(PortResultSchema),
  });
}

export interface ResultPageRequest {
  /** Output port index; Texera's default is 0. */
  port?: number;
  /** 1-based page number, as result-service counts pages. */
  pageIndex: number;
  pageSize: number;
}

/** One page of an operator's table output (GET /api/results/executions/:eid/operators/:opId/pages). */
export function getResultPage(
  eid: number,
  operatorId: string,
  { port = 0, pageIndex, pageSize }: ResultPageRequest,
): Promise<ResultPage> {
  const query = new URLSearchParams({
    port: String(port),
    pageIndex: String(pageIndex),
    pageSize: String(pageSize),
  });
  const path = `/api/results/executions/${eid}/operators/${encodeURIComponent(operatorId)}/pages?${query}`;
  return apiFetch<ResultPage>(path, { schema: ResultPageSchema as z.ZodType<ResultPage, unknown> });
}

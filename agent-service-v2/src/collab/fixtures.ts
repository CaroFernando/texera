import { SignJWT } from "jose";
import type { OperatorPredicate, WorkflowContent } from "@texera-v2/protocol";
import { TexeraError, type PersistInput, type TexeraClient, type TexeraWorkflow } from "../texera/client";

export const TEST_SECRET = "test-secret-0123456789abcdef";

export function operator(id: string, props: Record<string, unknown> = {}): OperatorPredicate {
  return {
    operatorID: id,
    operatorType: "ScanSource",
    operatorVersion: "1",
    operatorProperties: props,
    inputPorts: [],
    outputPorts: [{ portID: "output-0" }],
    showAdvanced: false,
  };
}

export function workflow(parts: Partial<WorkflowContent> = {}): WorkflowContent {
  return {
    operators: [],
    operatorPositions: {},
    links: [],
    commentBoxes: [],
    settings: { dataTransferBatchSize: 400, executionMode: "PIPELINED" },
    ...parts,
  };
}

export async function tokenFor(uid: number, name = `user${uid}`): Promise<string> {
  return new SignJWT({ userId: uid, sub: name, email: `${name}@example.com`, role: "REGULAR" })
    .setProtectedHeader({ alg: "HS256" })
    .setExpirationTime(Math.floor(Date.now() / 1000) + 3600)
    .sign(new TextEncoder().encode(TEST_SECRET));
}

/** In-memory stand-in for the Texera dashboard. Records calls; can deny tokens or fail persists. */
export function fakeTexera(
  opts: { content?: WorkflowContent; readonly?: boolean; denyStatus?: number; allowedTokens?: string[] } = {},
) {
  const calls = {
    get: [] as { wid: number; token: string }[],
    persist: [] as { input: PersistInput; token: string }[],
  };
  let persistFailures = 0;
  const allowed = opts.allowedTokens ? new Set(opts.allowedTokens) : undefined;
  const client: TexeraClient = {
    async getWorkflow(wid, token): Promise<TexeraWorkflow> {
      calls.get.push({ wid, token });
      if (opts.denyStatus !== undefined) throw new TexeraError(opts.denyStatus, "denied");
      if (allowed && !allowed.has(token)) throw new TexeraError(403, "No sufficient access privilege.");
      return {
        wid,
        name: "Demo workflow",
        description: "demo",
        content: structuredClone(opts.content ?? workflow()),
        readonly: opts.readonly ?? false,
      };
    },
    async persistWorkflow(input, token) {
      if (persistFailures > 0) {
        persistFailures--;
        throw new TexeraError(500, "persist failed");
      }
      calls.persist.push({ input: structuredClone(input), token });
    },
  };
  return {
    client,
    calls,
    failNextPersists(n: number) {
      persistFailures = n;
    },
  };
}

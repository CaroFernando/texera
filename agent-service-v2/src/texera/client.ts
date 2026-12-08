import { EMPTY_WORKFLOW_CONTENT, type WorkflowContent } from "@texera-v2/protocol";

/** A non-2xx answer from the Texera dashboard service. */
export class TexeraError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "TexeraError";
  }
}

export interface TexeraWorkflow {
  wid: number;
  name: string;
  description: string;
  content: WorkflowContent;
  readonly: boolean;
}

export interface PersistInput {
  wid: number;
  name: string;
  description: string;
  content: WorkflowContent;
}

export interface TexeraClient {
  getWorkflow(wid: number, token: string): Promise<TexeraWorkflow>;
  persistWorkflow(input: PersistInput, token: string): Promise<void>;
}

/** One share-list entry: a user the workflow was shared with, and their privilege. */
export interface WorkflowAccessEntry {
  email: string;
  name: string;
  privilege: "READ" | "WRITE";
}

/** Access calls used by chat (owner name and share list for @mentions). Kept apart from TexeraClient. */
export interface TexeraAccessClient {
  getOwnerName(wid: number, token: string): Promise<string>;
  getAccessList(wid: number, token: string): Promise<WorkflowAccessEntry[]>;
}

/** Parses the workflow `content` string the dashboard stores. Empty or invalid JSON becomes an empty workflow. */
export function parseWorkflowContent(raw: unknown): WorkflowContent {
  let value: unknown = raw;
  if (typeof raw === "string") {
    if (raw.trim() === "") return structuredClone(EMPTY_WORKFLOW_CONTENT);
    try {
      value = JSON.parse(raw);
    } catch {
      return structuredClone(EMPTY_WORKFLOW_CONTENT);
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return structuredClone(EMPTY_WORKFLOW_CONTENT);
  return { ...structuredClone(EMPTY_WORKFLOW_CONTENT), ...(value as Partial<WorkflowContent>) };
}

async function errorMessage(res: Response): Promise<string> {
  const text = await res.text().catch(() => "");
  try {
    const parsed = JSON.parse(text) as { message?: unknown };
    if (typeof parsed.message === "string" && parsed.message) return parsed.message;
  } catch {
    // not JSON; fall through to the raw text
  }
  return text || res.statusText || `HTTP ${res.status}`;
}

export function createTexeraClient(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
): TexeraClient & TexeraAccessClient {
  const base = baseUrl.replace(/\/+$/, "");

  async function call(path: string, init: { method: string; body?: string }, token: string): Promise<unknown> {
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (init.body !== undefined) headers["Content-Type"] = "application/json";
    const res = await fetchImpl(`${base}${path}`, { method: init.method, headers, body: init.body });
    if (!res.ok) throw new TexeraError(res.status, await errorMessage(res));
    return res.json().catch(() => undefined);
  }

  async function callText(path: string, token: string): Promise<string> {
    const res = await fetchImpl(`${base}${path}`, { method: "GET", headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new TexeraError(res.status, await errorMessage(res));
    return (await res.text()).trim();
  }

  return {
    async getOwnerName(wid, token) {
      return callText(`/api/access/workflow/owner/${wid}`, token);
    },
    async getAccessList(wid, token) {
      const body = await call(`/api/access/workflow/list/${wid}`, { method: "GET" }, token);
      if (!Array.isArray(body)) return [];
      const entries: WorkflowAccessEntry[] = [];
      for (const item of body as Record<string, unknown>[]) {
        const privilege = item.privilege;
        if (typeof item.email !== "string" || typeof item.name !== "string") continue;
        if (privilege !== "READ" && privilege !== "WRITE") continue;
        entries.push({ email: item.email, name: item.name, privilege });
      }
      return entries;
    },
    async getWorkflow(wid, token) {
      const d = (await call(`/api/workflow/${wid}`, { method: "GET" }, token)) as Record<string, unknown>;
      return {
        wid: Number(d.wid ?? wid),
        name: typeof d.name === "string" ? d.name : "",
        description: typeof d.description === "string" ? d.description : "",
        content: parseWorkflowContent(d.content),
        readonly: d.readonly === true,
      };
    },
    async persistWorkflow(input, token) {
      await call(
        "/api/workflow/persist",
        {
          method: "POST",
          body: JSON.stringify({
            wid: input.wid,
            name: input.name,
            description: input.description,
            content: JSON.stringify(input.content),
          }),
        },
        token,
      );
    },
  };
}

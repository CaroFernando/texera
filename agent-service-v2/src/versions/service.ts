import { z } from "zod";
import { parseWorkflowContent, type TexeraClient, TexeraError } from "../texera/client";
import type { SessionUser } from "@texera-v2/protocol";
import type { ProposalChatPort } from "../chat/system";
import type { ProposalService } from "../proposals/service";
import type { VersionWriter } from "./writer";
import { logger } from "../logger";

export const RestoreRequestSchema = z.object({ vid: z.number().int().positive() });

/** An error the HTTP layer maps to a status code. */
export class VersionError extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 502,
    message: string,
  ) {
    super(message);
    this.name = "VersionError";
  }
}

export interface VersionServiceDeps {
  /** Texera dashboard base URL (TEXERA_DASHBOARD_SERVICE_ENDPOINT). */
  texeraEndpoint: string;
  fetchImpl?: typeof fetch;
  texera: Pick<TexeraClient, "getWorkflow">;
  writer: VersionWriter;
  proposals: Pick<ProposalService, "runExclusive">;
  chat: Pick<ProposalChatPort, "postSystem">;
  /** Chats of a workflow, to tell them about the restore. */
  listChatIds(wid: number): Promise<string[]>;
}

export interface RestoreResult {
  wid: number;
  vid: number;
  staleProposals: number;
}

export interface VersionService {
  /** Writers only. Replaces the workflow with the content of version `vid`. */
  restore(user: SessionUser, token: string, wid: number, vid: number): Promise<RestoreResult>;
}

/** Texera's list entry (WorkflowVersionResource.VersionEntry); only the time is used here. */
interface VersionListEntry {
  vId: number;
  creationTime: number | string;
}

export function createVersionService(deps: VersionServiceDeps): VersionService {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const base = deps.texeraEndpoint.replace(/\/+$/, "");

  async function writable(token: string, wid: number) {
    try {
      const wf = await deps.texera.getWorkflow(wid, token);
      if (wf.readonly) throw new VersionError(403, "You have read-only access to this workflow");
    } catch (err) {
      if (err instanceof VersionError) throw err;
      if (err instanceof TexeraError) {
        if (err.status === 401 || err.status === 403) throw new VersionError(403, "No access to this workflow");
        if (err.status === 404) throw new VersionError(404, "Workflow not found");
        throw new VersionError(502, `Texera could not answer: ${err.message}`);
      }
      throw err;
    }
  }

  /** Texera's time of a version, as text; a best effort for the chat message. */
  async function whenOf(wid: number, vid: number, token: string): Promise<string> {
    try {
      const res = await fetchImpl(`${base}/api/version/${wid}`, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) return "an earlier version";
      const entries = (await res.json()) as VersionListEntry[];
      const entry = entries.find(e => e.vId === vid);
      if (!entry) return "an earlier version";
      const at = new Date(entry.creationTime);
      return Number.isNaN(at.getTime()) ? "an earlier version" : at.toISOString();
    } catch {
      return "an earlier version";
    }
  }

  return {
    async restore(user, token, wid, vid) {
      await writable(token, wid);

      let res: Response;
      try {
        res = await fetchImpl(`${base}/api/version/${wid}/${vid}`, { headers: { Authorization: `Bearer ${token}` } });
      } catch {
        throw new VersionError(502, "Texera could not be reached");
      }
      if (res.status === 404) throw new VersionError(404, "Version not found");
      if (!res.ok) throw new VersionError(502, `Texera answered HTTP ${res.status}`);
      const body = (await res.json()) as { content?: unknown };
      const content = parseWorkflowContent(body.content);

      const when = await whenOf(wid, vid, token);
      // The replace and the staling of pending proposals run as one step in the workflow's decision queue, so an
      // accept or revert can neither slip between them nor apply against the content being replaced.
      const staleProposals = await deps.proposals.runExclusive(wid, async locked => {
        await deps.writer.replace(wid, token, user, content, `restored version ${when}`);
        return locked.staleAllPending(wid, user, "restored an older version");
      });

      for (const chatId of await deps.listChatIds(wid)) {
        try {
          await deps.chat.postSystem(chatId, `${user.name} restored the version from ${when}`);
        } catch (err) {
          logger.error({ err, wid }, "could not post the restore message");
        }
      }
      return { wid, vid, staleProposals };
    },
  };
}

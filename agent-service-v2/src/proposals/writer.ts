import {
  applyCommandsToDoc,
  collabRoomName,
  yDocToWorkflow,
  type Command,
  type SessionUser,
  type WorkflowContent,
} from "@texera-v2/protocol";
import type { AgentContext, CollabContext, CollabServer } from "../collab/server";

export interface WriteResult {
  /** Workflow content before the commands (read from the live doc). */
  before: WorkflowContent;
  /** Workflow content after the valid commands. */
  after: WorkflowContent;
  /** Commands that were skipped, with the reason. */
  errors: { commandId: string; message: string }[];
}

/** Applies agent commands to a workflow as the server, through the collab room (so open clients see them). */
export interface WorkflowWriter {
  apply(wid: number, token: string, user: SessionUser, commands: Command[], agent: AgentContext): Promise<WriteResult>;
}

/**
 * Opens a server-side direct connection to `wf:<wid>`, applies the commands in one Yjs transaction tagged with the
 * agent context (the collab server records it as an agent change), then disconnects. Disconnecting persists the
 * workflow to Texera with `token` (onStoreDocument uses the connection's context).
 */
export function createWorkflowWriter(deps: { collab: CollabServer }): WorkflowWriter {
  const { collab } = deps;

  return {
    async apply(wid, token, user, commands, agent) {
      const documentName = collabRoomName(wid);
      const { readonly } = await collab.authorize(documentName, user, token);
      if (readonly) throw new Error(`workflow ${wid} is read-only for this user`);

      const context: CollabContext = { user, token, agent };
      const conn = await collab.hocuspocus.openDirectConnection(documentName, context);
      const out: { result?: WriteResult } = {};
      try {
        await conn.transact(doc => {
          const before = yDocToWorkflow(doc);
          const applied = applyCommandsToDoc(doc, before, commands);
          out.result = { before, after: yDocToWorkflow(doc), errors: applied.errors };
        });
      } finally {
        await conn.disconnect();
      }
      if (!out.result) throw new Error(`workflow ${wid}: the write did not run`);
      return out.result;
    },
  };
}

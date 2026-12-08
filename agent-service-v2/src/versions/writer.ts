import {
  collabRoomName,
  workflowToYDoc,
  yDocToWorkflow,
  type SessionUser,
  type WorkflowContent,
} from "@texera-v2/protocol";
import type { CollabServer } from "../collab/server";
import type { Ledger } from "../ledger/service";

export interface ReplaceResult {
  before: WorkflowContent;
  after: WorkflowContent;
}

/** Replaces a whole workflow through its collab room, so open clients see the restored content. */
export interface VersionWriter {
  replace(
    wid: number,
    token: string,
    user: SessionUser,
    content: WorkflowContent,
    label: string,
  ): Promise<ReplaceResult>;
}

/** The maps the workflow doc is made of; clearing them and re-seeding replaces the content. */
const WORKFLOW_MAPS = ["operatorIDMap", "operatorLinkMap", "elementPositionMap", "commentBoxMap", "contentMeta"];

/**
 * Replaces the doc in ONE Yjs transaction over a server-side direct connection (a user-origin edit, so the collab server
 * does not attribute it to an agent). Disconnecting persists the result to Texera with `token`. The ledger records the
 * per-entity changes as the user, plus a "restoreVersion" event.
 */
export function createVersionWriter(deps: { collab: CollabServer; ledger: Ledger }): VersionWriter {
  const { collab, ledger } = deps;

  return {
    async replace(wid, token, user, content, label) {
      const documentName = collabRoomName(wid);
      const { readonly } = await collab.authorize(documentName, user, token);
      if (readonly) throw new Error(`workflow ${wid} is read-only for this user`);

      const conn = await collab.hocuspocus.openDirectConnection(documentName, { user, token });
      const out: { result?: ReplaceResult } = {};
      try {
        await conn.transact(doc => {
          const before = yDocToWorkflow(doc);
          for (const key of WORKFLOW_MAPS) {
            const map = doc.getMap(key);
            for (const k of [...map.keys()]) map.delete(k);
          }
          workflowToYDoc(content, doc);
          out.result = { before, after: yDocToWorkflow(doc) };
        });
      } finally {
        await conn.disconnect();
      }
      const result = out.result;
      if (!result) throw new Error(`workflow ${wid}: the restore did not run`);

      const author = { kind: "user" as const, uid: user.uid, name: user.name };
      await ledger.record(wid, author, result.before, result.after);
      await ledger.append(wid, author, { op: "restoreVersion", entityId: null, before: null, after: { label } });
      return result;
    },
  };
}

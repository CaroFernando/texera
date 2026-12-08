import { addOperator, yDocToWorkflow, type SessionUser, type WorkflowContent } from "@texera-v2/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { operator, tokenFor } from "./fixtures";
import { startLiveServer, waitFor, type LiveServer } from "./live-testkit";

const ALICE: SessionUser = { uid: 1, name: "alice", email: "alice@example.com", role: "REGULAR" };
const AGENT = { handle: "texera", name: "Texera", label: "Texera (proposal #1)" };

const servers: LiveServer[] = [];
afterEach(async () => {
  while (servers.length) await servers.pop()!.close();
});

async function start(opts: Parameters<typeof startLiveServer>[0] = {}) {
  const server = await startLiveServer(opts);
  servers.push(server);
  return server;
}

const operatorIds = (c: WorkflowContent) => c.operators.map(o => o.operatorID);

describe("collab server: agent-origin edits", () => {
  it("records a server-side agent write as an agent change, named after the agent label", async () => {
    const server = await start();
    const token = await tokenFor(1, "alice");
    const alice = server.connect(token);
    await waitFor(() => alice.state.synced);

    const conn = await server.collab.hocuspocus.openDirectConnection("wf:42", { user: ALICE, token, agent: AGENT });
    await conn.transact(doc => addOperator(doc, operator("agentop"), { x: 0, y: 0 }));
    await conn.disconnect();

    await waitFor(() => server.changes.rows.some(r => r.authorKind === "agent"));
    const row = server.changes.rows.find(r => r.authorKind === "agent")!;
    expect(row).toMatchObject({ authorName: "Texera (proposal #1)", authorUid: null, entityId: "agentop" });
    expect(row.authorKind).toBe("agent");
    await waitFor(() => operatorIds(yDocToWorkflow(alice.doc)).includes("agentop"));
  });

  it("calls onUserChanges with the user and the content before and after a batch of user edits", async () => {
    const calls: { wid: number; uid: number; before: string[]; after: string[] }[] = [];
    const server = await start({
      onUserChanges: (wid, user, before, after) => {
        calls.push({ wid, uid: user.uid, before: operatorIds(before), after: operatorIds(after) });
      },
    });
    const token = await tokenFor(1, "alice");
    const alice = server.connect(token);
    await waitFor(() => alice.state.synced);

    addOperator(alice.doc, operator("typed"), { x: 0, y: 0 });
    await waitFor(() => calls.length > 0);
    expect(calls[0]).toEqual({ wid: 42, uid: 1, before: ["seed"], after: ["seed", "typed"] });
  });

  it("a hook that throws does not break collaboration", async () => {
    const server = await start({
      onUserChanges: () => {
        throw new Error("boom");
      },
    });
    const token = await tokenFor(1, "alice");
    const alice = server.connect(token);
    await waitFor(() => alice.state.synced);
    addOperator(alice.doc, operator("typed"), { x: 0, y: 0 });
    await waitFor(() => server.changes.rows.some(r => r.authorKind === "user"));
    expect(server.changes.rows.some(r => r.authorKind === "user" && r.entityId === "typed")).toBe(true);
  });
});

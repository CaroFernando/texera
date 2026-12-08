import { yDocToWorkflow, type Command, type SessionUser } from "@texera-v2/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { operator, tokenFor } from "../collab/fixtures";
import { startLiveServer, waitFor, type LiveServer } from "../collab/live-testkit";
import { createWorkflowWriter } from "./writer";

const ALICE: SessionUser = { uid: 1, name: "alice", email: "alice@example.com", role: "REGULAR" };
const AGENT = { handle: "texera", name: "Texera", label: "Texera (proposal #3)" };

const servers: LiveServer[] = [];
afterEach(async () => {
  while (servers.length) await servers.pop()!.close();
});

const addCmd = (id: string): Command => ({
  id: `add-${id}`,
  rationale: "add it",
  op: "addOperator",
  operator: operator(id),
  position: { x: 5, y: 6 },
});

describe("workflow writer (integration with a live collab room)", () => {
  it("applies commands to a loaded room so connected clients see them, and persists to Texera", async () => {
    const server = await startLiveServer();
    servers.push(server);
    const token = await tokenFor(1, "alice");
    const alice = server.connect(token);
    await waitFor(() => alice.state.synced);

    const writer = createWorkflowWriter({ collab: server.collab });
    const result = await writer.apply(42, token, ALICE, [addCmd("agent-op")], AGENT);

    expect(result.errors).toEqual([]);
    expect(result.before.operators.map(o => o.operatorID)).toEqual(["seed"]);
    expect(result.after.operators.map(o => o.operatorID)).toEqual(["seed", "agent-op"]);
    expect(result.after.operatorPositions["agent-op"]).toEqual({ x: 5, y: 6 });

    await waitFor(() => yDocToWorkflow(alice.doc).operators.some(o => o.operatorID === "agent-op"));
    await waitFor(() => server.texera.calls.persist.length > 0);
    const persisted = server.texera.calls.persist.at(-1)!;
    expect(persisted.token).toBe(token);
    expect(persisted.input.content.operators.map(o => o.operatorID)).toEqual(["seed", "agent-op"]);

    await waitFor(() => server.changes.rows.some(r => r.authorKind === "agent"));
    expect(server.changes.rows.find(r => r.authorKind === "agent")?.authorName).toBe("Texera (proposal #3)");
  });

  it("reports commands that do not apply as errors and leaves the rest applied", async () => {
    const server = await startLiveServer();
    servers.push(server);
    const token = await tokenFor(1, "alice");
    const writer = createWorkflowWriter({ collab: server.collab });
    const bad: Command = { id: "rm", rationale: "x", op: "removeOperator", operatorId: "missing" };
    const result = await writer.apply(42, token, ALICE, [bad, addCmd("ok")], AGENT);
    expect(result.errors.map(e => e.commandId)).toEqual(["rm"]);
    expect(result.after.operators.map(o => o.operatorID)).toEqual(["seed", "ok"]);
  });

  it("refuses to write for a user Texera reports as read-only", async () => {
    const server = await startLiveServer({ texera: { readonly: true } });
    servers.push(server);
    const writer = createWorkflowWriter({ collab: server.collab });
    await expect(writer.apply(42, await tokenFor(1, "alice"), ALICE, [addCmd("x")], AGENT)).rejects.toThrow(
      "read-only",
    );
  });
});

import { yDocToWorkflow, type SessionUser, type WorkflowContent } from "@texera-v2/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { createLedger } from "../ledger/service";
import { operator, tokenFor, workflow } from "../collab/fixtures";
import { startLiveServer, waitFor, type LiveServer } from "../collab/live-testkit";
import { createVersionService, VersionError } from "./service";
import { createVersionWriter } from "./writer";

const ALICE: SessionUser = { uid: 1, name: "alice", email: "alice@example.com", role: "REGULAR" };
const OLD: WorkflowContent = workflow({ operators: [operator("old")] });
const CREATED = Date.UTC(2026, 11, 1, 12, 0, 0);

const servers: LiveServer[] = [];
afterEach(async () => {
  while (servers.length) await servers.pop()!.close();
});

/** Texera's version endpoints: the content of version 5, and the list with its time. */
function texeraFetch(status = 200) {
  const calls: string[] = [];
  const fetchImpl = (async (url: string) => {
    calls.push(url);
    if (url.endsWith("/api/version/42/5")) {
      if (status !== 200) return new Response("", { status });
      return new Response(JSON.stringify({ wid: 42, name: "old", content: JSON.stringify(OLD) }), { status: 200 });
    }
    if (url.endsWith("/api/version/42")) {
      return new Response(JSON.stringify([{ vId: 5, creationTime: CREATED, content: "", importance: true }]), {
        status: 200,
      });
    }
    return new Response("", { status: 404 });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

async function setup(texera: { readonly?: boolean } = {}) {
  const server = await startLiveServer({ texera });
  servers.push(server);
  const writer = createVersionWriter({ collab: server.collab, ledger: createLedger(server.changes) });
  const proposalCalls: { wid: number; reason: string }[] = [];
  const systemMessages: { chatId: string; text: string }[] = [];
  const tex = texeraFetch();
  const service = createVersionService({
    texeraEndpoint: "http://texera.local",
    fetchImpl: tex.fetchImpl,
    texera: server.texera.client,
    writer,
    proposals: {
      async runExclusive<T>(
        _wid: number,
        work: (locked: { staleAllPending: (w: number, u: SessionUser, r: string) => Promise<number> }) => Promise<T>,
      ): Promise<T> {
        return work({
          async staleAllPending(wid: number, _user: SessionUser, reason: string): Promise<number> {
            proposalCalls.push({ wid, reason });
            return 2;
          },
        });
      },
    },
    chat: {
      async postSystem(chatId: string, text: string): Promise<void> {
        systemMessages.push({ chatId, text });
      },
    },
    async listChatIds() {
      return ["chat-1"];
    },
  });
  return { server, service, proposalCalls, systemMessages, tex };
}

describe("version restore", () => {
  it("replaces the open workflow for connected clients, records it in the ledger, and makes pending proposals stale", async () => {
    const { server, service, proposalCalls, systemMessages } = await setup();
    const token = await tokenFor(1, "alice");
    const alice = server.connect(token);
    await waitFor(() => alice.state.synced);

    const result = await service.restore(ALICE, token, 42, 5);
    expect(result).toEqual({ wid: 42, vid: 5, staleProposals: 2 });

    await waitFor(
      () =>
        yDocToWorkflow(alice.doc)
          .operators.map(o => o.operatorID)
          .join() === "old",
    );
    await waitFor(() => server.texera.calls.persist.length > 0);
    expect(server.texera.calls.persist.at(-1)?.input.content.operators.map(o => o.operatorID)).toEqual(["old"]);
    // Exactly one restore event, however many entities the replace touched.
    expect(server.changes.rows.filter(r => r.op === "restoreVersion")).toHaveLength(1);
    expect(server.changes.rows.some(r => r.authorKind === "user" && r.entityId === "old")).toBe(true);
    expect(proposalCalls).toEqual([{ wid: 42, reason: "restored an older version" }]);
    expect(systemMessages).toEqual([
      { chatId: "chat-1", text: `alice restored the version from ${new Date(CREATED).toISOString()}` },
    ]);
  });

  it("a read-only user gets 403 and nothing is written", async () => {
    const { server, service } = await setup({ readonly: true });
    await expect(service.restore(ALICE, await tokenFor(1, "alice"), 42, 5)).rejects.toMatchObject({ status: 403 });
    expect(server.texera.calls.persist).toHaveLength(0);
  });

  it("an unknown version is 404", async () => {
    const { server } = await setup();
    const service = createVersionService({
      texeraEndpoint: "http://texera.local",
      fetchImpl: texeraFetch(404).fetchImpl,
      texera: server.texera.client,
      writer: createVersionWriter({ collab: server.collab, ledger: createLedger(server.changes) }),
      proposals: {
        async runExclusive<T>(
          _wid: number,
          work: (locked: { staleAllPending: (w: number, u: SessionUser, r: string) => Promise<number> }) => Promise<T>,
        ): Promise<T> {
          return work({ staleAllPending: async () => 0 });
        },
      },
      chat: { postSystem: async () => undefined },
      listChatIds: async () => [],
    });
    const err = await service.restore(ALICE, await tokenFor(1, "alice"), 42, 5).catch(e => e);
    expect(err).toBeInstanceOf(VersionError);
    expect((err as VersionError).status).toBe(404);
  });
});

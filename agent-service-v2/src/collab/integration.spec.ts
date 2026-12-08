import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import { addOperator, COLLAB_PATH, patchOperatorProperties, readOperator, yDocToWorkflow } from "@texera-v2/protocol";
import pino from "pino";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import * as Y from "yjs";
import { createLedger } from "../ledger/service";
import { createMemoryChangeStore } from "../ledger/store";
import { startCollab } from "./attach";
import { createMemoryDocStore } from "./doc-store";
import { fakeTexera, operator, TEST_SECRET, tokenFor, workflow } from "./fixtures";
import { createCollabServer } from "./server";

const waitFor = async (cond: () => boolean, timeoutMs = 3000) => {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error("timed out waiting for condition");
    await new Promise(r => setTimeout(r, 20));
  }
};

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function startServer(texeraOpts: Parameters<typeof fakeTexera>[0] = {}) {
  const texera = fakeTexera({ content: workflow({ operators: [operator("seed")] }), ...texeraOpts });
  const docStore = createMemoryDocStore();
  const changes = createMemoryChangeStore();
  const collab = createCollabServer({
    texera: texera.client,
    docStore,
    ledger: createLedger(changes),
    jwtSecret: TEST_SECRET,
    logger: pino({ level: "silent" }),
    debounceMs: 50,
    maxDebounceMs: 200,
    changeDebounceMs: 20,
    persistRetryDelaysMs: [10],
  });
  const http: Server = createServer();
  const attached = startCollab(http, collab.hocuspocus);
  await new Promise<void>(r => http.listen(0, "127.0.0.1", r));
  const url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}${COLLAB_PATH}`;
  cleanups.push(async () => {
    await attached.close();
    await new Promise<void>(r => http.close(() => r()));
  });
  return { url, texera, docStore, changes, collab };
}

function connect(url: string, token: string, name = "wf:42") {
  const doc = new Y.Doc();
  const state = { synced: false, authFailed: "" };
  const websocketProvider = new HocuspocusProviderWebsocket({ url, WebSocketPolyfill: WebSocket });
  const provider = new HocuspocusProvider({
    websocketProvider,
    name,
    document: doc,
    token,
    onSynced: () => (state.synced = true),
    onAuthenticationFailed: ({ reason }) => (state.authFailed = reason || "failed"),
  });
  provider.attach();
  cleanups.push(() => {
    provider.destroy();
    websocketProvider.destroy();
  });
  return { doc, provider, state };
}

describe("collab server (two real clients over WebSocket)", () => {
  it("syncs edits between users, persists to Texera with the last writer's token and records both in the ledger", async () => {
    const { url, texera, docStore, changes } = await startServer();
    const aliceToken = await tokenFor(1, "alice");
    const bobToken = await tokenFor(2, "bob");
    const alice = connect(url, aliceToken);
    const bob = connect(url, bobToken);
    await waitFor(() => alice.state.synced && bob.state.synced);

    // Both start from the seeded Texera content.
    expect(readOperator(alice.doc, "seed")).toBeTruthy();
    expect(readOperator(bob.doc, "seed")).toBeTruthy();

    addOperator(alice.doc, operator("filter-1", { condition: "x > 1" }), { x: 10, y: 20 });
    await waitFor(() => readOperator(bob.doc, "filter-1") !== undefined);

    patchOperatorProperties(bob.doc, "filter-1", { condition: "x > 2" });
    await waitFor(() => readOperator(alice.doc, "filter-1")?.operatorProperties.condition === "x > 2");

    await waitFor(() => texera.calls.persist.length > 0 && docStore.rows.has(42) && changes.rows.length >= 2);
    const last = texera.calls.persist.at(-1)!;
    expect(last.input.wid).toBe(42);
    expect(last.token).toBe(bobToken);
    expect(last.input.content.operators.find(o => o.operatorID === "filter-1")?.operatorProperties).toEqual({
      condition: "x > 2",
    });

    const authors = changes.rows.map(r => `${r.authorName}:${r.op}`);
    expect(authors).toContain("alice:addOperator");
    expect(authors).toContain("bob:setProperties");

    // The stored Yjs state reproduces the same content.
    const restored = new Y.Doc();
    Y.applyUpdate(restored, docStore.rows.get(42)!.ystate);
    expect(
      yDocToWorkflow(restored)
        .operators.map(o => o.operatorID)
        .sort(),
    ).toEqual(["filter-1", "seed"]);
  });

  it("rejects an invalid token and rooms the user may not open", async () => {
    const { url } = await startServer({ denyStatus: 403 });
    const denied = connect(url, await tokenFor(3));
    const garbage = connect(url, "not-a-token");
    await waitFor(() => denied.state.authFailed !== "" && garbage.state.authFailed !== "");
    expect(denied.state.synced).toBe(false);
    expect(garbage.state.synced).toBe(false);
  });

  it("keeps read-only users from changing the shared doc", async () => {
    const readonly = await startServer({ readonly: true });
    const viewer = connect(readonly.url, await tokenFor(4, "viewer"));
    await waitFor(() => viewer.state.synced);
    addOperator(viewer.doc, operator("sneaky"), { x: 0, y: 0 });
    await new Promise(r => setTimeout(r, 200));
    expect(readonly.collab.state.rooms.get("wf:42")?.doc.getMap("operatorIDMap").has("sneaky")).toBe(false);
    expect(readonly.texera.calls.persist).toHaveLength(0);
  });
});

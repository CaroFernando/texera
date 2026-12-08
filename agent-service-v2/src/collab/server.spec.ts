import { addOperator, readOperator, workflowToYDoc } from "@texera-v2/protocol";
import pino from "pino";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { createLedger } from "../ledger/service";
import { createMemoryChangeStore } from "../ledger/store";
import { createMemoryDocStore } from "./doc-store";
import { fakeTexera, operator, TEST_SECRET, tokenFor, workflow } from "./fixtures";
import { contentHash } from "./hash";
import { createCollabServer } from "./server";

function setup(texeraOpts: Parameters<typeof fakeTexera>[0] = {}) {
  const texera = fakeTexera({ content: workflow({ operators: [operator("seed")] }), ...texeraOpts });
  const docStore = createMemoryDocStore();
  const changes = createMemoryChangeStore();
  const collab = createCollabServer({
    texera: texera.client,
    docStore,
    ledger: createLedger(changes),
    jwtSecret: TEST_SECRET,
    logger: pino({ level: "silent" }),
    persistRetryDelaysMs: [1, 1],
  });
  return { texera, docStore, changes, collab, hooks: collab.hooks };
}

async function authenticate(hooks: ReturnType<typeof setup>["hooks"], token: string, documentName = "wf:7") {
  const connectionConfig = { readOnly: false, isAuthenticated: false };
  const ctx = await hooks.onAuthenticate({ token, documentName, connectionConfig } as never);
  return { ctx, connectionConfig };
}

describe("onAuthenticate", () => {
  it("returns the user and token, and marks read-only connections", async () => {
    const { hooks } = setup({ readonly: true });
    const token = await tokenFor(5, "erin");
    const { ctx, connectionConfig } = await authenticate(hooks, token);
    expect(ctx.user).toMatchObject({ uid: 5, name: "erin" });
    expect(connectionConfig.readOnly).toBe(true);
  });

  it("rejects bad tokens, non-workflow rooms and Texera denials", async () => {
    const ok = setup();
    await expect(authenticate(ok.hooks, "nope")).rejects.toThrow();
    await expect(authenticate(ok.hooks, await tokenFor(1), "room-1")).rejects.toThrow();
    const denied = setup({ denyStatus: 404 });
    await expect(authenticate(denied.hooks, await tokenFor(1))).rejects.toThrow();
  });
});

describe("onLoadDocument", () => {
  it("seeds from Texera content when no state is stored", async () => {
    const { hooks } = setup();
    await authenticate(hooks, await tokenFor(1));
    const document = new Y.Doc();
    await hooks.onLoadDocument({ documentName: "wf:7", document } as never);
    expect(readOperator(document, "seed")).toBeTruthy();
  });

  it("applies the stored Yjs state when its hash matches Texera's content", async () => {
    const { hooks, docStore } = setup();
    const stored = workflowToYDoc(workflow({ operators: [operator("seed")] }));
    await docStore.save(7, Y.encodeStateAsUpdate(stored), contentHash(workflow({ operators: [operator("seed")] })));
    await authenticate(hooks, await tokenFor(1));
    const document = new Y.Doc();
    await hooks.onLoadDocument({ documentName: "wf:7", document } as never);
    // Same CRDT history: an update made on the stored doc applies cleanly.
    addOperator(stored, operator("later"), { x: 0, y: 0 });
    Y.applyUpdate(document, Y.encodeStateAsUpdate(stored));
    expect(readOperator(document, "later")).toBeTruthy();
  });

  it("reseeds and logs externalReload when the workflow changed outside v2", async () => {
    const { hooks, docStore, changes } = setup();
    const outdated = workflow({ operators: [operator("old")] });
    await docStore.save(7, Y.encodeStateAsUpdate(workflowToYDoc(outdated)), contentHash(outdated));
    await authenticate(hooks, await tokenFor(1));
    const document = new Y.Doc();
    await hooks.onLoadDocument({ documentName: "wf:7", document } as never);
    expect(readOperator(document, "seed")).toBeTruthy();
    expect(readOperator(document, "old")).toBeUndefined();
    expect(changes.rows.map(r => r.op)).toEqual(["externalReload"]);
  });
});

describe("onStoreDocument", () => {
  async function loaded(texeraOpts: Parameters<typeof fakeTexera>[0] = {}) {
    const s = setup(texeraOpts);
    const token = await tokenFor(2, "bob");
    const { ctx } = await authenticate(s.hooks, token);
    const document = new Y.Doc();
    await s.hooks.onLoadDocument({ documentName: "wf:7", document } as never);
    const store = () => s.hooks.onStoreDocument({ documentName: "wf:7", document, lastContext: ctx } as never);
    return { ...s, document, token, store };
  }

  it("skips persisting unchanged content", async () => {
    const { texera, store } = await loaded();
    await store();
    expect(texera.calls.persist).toHaveLength(0);
  });

  it("persists changed content with the last writer's token and saves the Yjs state", async () => {
    const { texera, docStore, document, token, store } = await loaded();
    addOperator(document, operator("new"), { x: 1, y: 1 });
    await store();
    expect(texera.calls.persist).toHaveLength(1);
    expect(texera.calls.persist[0].token).toBe(token);
    expect(texera.calls.persist[0].input).toMatchObject({ wid: 7, name: "Demo workflow", description: "demo" });
    expect(docStore.rows.get(7)?.contentHash).toBe(contentHash(texera.calls.persist[0].input.content));
    await store(); // nothing new since
    expect(texera.calls.persist).toHaveLength(1);
  });

  it("retries failed persists, and keeps the room when every attempt fails", async () => {
    const ok = await loaded();
    ok.texera.failNextPersists(2);
    addOperator(ok.document, operator("new"), { x: 1, y: 1 });
    await ok.store();
    expect(ok.texera.calls.persist).toHaveLength(1);

    const failing = await loaded();
    failing.texera.failNextPersists(5);
    addOperator(failing.document, operator("new"), { x: 1, y: 1 });
    await failing.store();
    expect(failing.texera.calls.persist).toHaveLength(0);
    // The Yjs state is kept under the hash Texera still has (recovery on reload), not the new one.
    expect(failing.docStore.rows.get(7)?.contentHash).toBe(contentHash(workflow({ operators: [operator("seed")] })));
    expect(failing.collab.state.rooms.has("wf:7")).toBe(true);
  });
});

describe("review fixes", () => {
  /** Texera that serves read-only users a pinned copy and writers the live workflow. */
  function splitTexera(viewerToken: string) {
    const calls: { name: string; description: string; token: string }[] = [];
    const client = {
      async getWorkflow(wid: number, token: string) {
        const viewer = token === viewerToken;
        return {
          wid,
          name: viewer ? "Pinned name" : "Live name",
          description: viewer ? "pinned" : "live",
          content: workflow({ operators: [operator(viewer ? "pinned-op" : "live-op")] }),
          readonly: viewer,
        };
      },
      async persistWorkflow(input: { name: string; description: string }, token: string) {
        calls.push({ name: input.name, description: input.description, token });
      },
    };
    return { client: client as never, calls };
  }

  async function serverWith(texera: unknown) {
    const docStore = createMemoryDocStore();
    const collab = createCollabServer({
      texera: texera as never,
      docStore,
      ledger: createLedger(createMemoryChangeStore()),
      jwtSecret: TEST_SECRET,
      logger: pino({ level: "silent" }),
      persistRetryDelaysMs: [1],
    });
    return { collab, hooks: collab.hooks, docStore };
  }

  it("a read-only user joining a loaded room does not change what writers persist", async () => {
    const viewer = await tokenFor(9, "viewer");
    const writer = await tokenFor(2, "writer");
    const texera = splitTexera(viewer);
    const { hooks } = await serverWith(texera.client);
    const { ctx } = await authenticate(hooks, writer);
    const document = new Y.Doc();
    await hooks.onLoadDocument({ documentName: "wf:7", document } as never);
    await authenticate(hooks, viewer); // must not overwrite the room's name/description/content
    addOperator(document, operator("edit"), { x: 0, y: 0 });
    await hooks.onStoreDocument({ documentName: "wf:7", document, lastContext: ctx } as never);
    expect(texera.calls).toEqual([{ name: "Live name", description: "live", token: writer }]);
    expect(readOperator(document, "pinned-op")).toBeUndefined();
  });

  it("a room first opened by a read-only user switches to the live content when a writer joins, and is not persisted before", async () => {
    const viewer = await tokenFor(9, "viewer");
    const writer = await tokenFor(2, "writer");
    const texera = splitTexera(viewer);
    const { hooks } = await serverWith(texera.client);
    const { ctx: viewerCtx } = await authenticate(hooks, viewer);
    const document = new Y.Doc();
    await hooks.onLoadDocument({ documentName: "wf:7", document } as never);
    expect(readOperator(document, "pinned-op")).toBeTruthy();
    await hooks.onStoreDocument({ documentName: "wf:7", document, lastContext: viewerCtx } as never);
    expect(texera.calls).toHaveLength(0);

    await authenticate(hooks, writer);
    expect(readOperator(document, "live-op")).toBeTruthy();
    expect(readOperator(document, "pinned-op")).toBeUndefined();
  });

  it("survives malformed entries written into the shared maps", async () => {
    const { hooks } = setup();
    const { ctx } = await authenticate(hooks, await tokenFor(1));
    const document = new Y.Doc();
    await hooks.onLoadDocument({ documentName: "wf:7", document } as never);
    document.getMap("operatorIDMap").set("junk", "not an operator" as never);
    document.getMap("commentBoxMap").set("box", null as never);
    document.getMap("operatorLinkMap").set("l", 42 as never);
    const origin = { source: "connection", connection: { context: ctx } };
    await expect(
      hooks.onChange({ documentName: "wf:7", document, transactionOrigin: origin, context: ctx } as never),
    ).resolves.toBeUndefined();
    await expect(
      hooks.onStoreDocument({ documentName: "wf:7", document, lastContext: ctx } as never),
    ).resolves.toBeUndefined();
  });

  it("keeps the Yjs state under Texera's hash when every persist fails, so a reload restores the edits", async () => {
    const s = setup();
    const { ctx } = await authenticate(s.hooks, await tokenFor(2));
    const document = new Y.Doc();
    await s.hooks.onLoadDocument({ documentName: "wf:7", document } as never);
    s.texera.failNextPersists(10);
    addOperator(document, operator("unsaved"), { x: 0, y: 0 });
    await s.hooks.onStoreDocument({ documentName: "wf:7", document, lastContext: ctx } as never);
    expect(s.texera.calls.persist).toHaveLength(0);

    // Unload, then a fresh load with Texera still holding the old content: the edit comes back.
    await s.hooks.afterUnloadDocument({ documentName: "wf:7" });
    await authenticate(s.hooks, await tokenFor(2));
    const reloaded = new Y.Doc();
    await s.hooks.onLoadDocument({ documentName: "wf:7", document: reloaded } as never);
    expect(readOperator(reloaded, "unsaved")).toBeTruthy();
  });

  it("drops cached metadata and tokens when a room unloads", async () => {
    const { hooks, collab } = setup();
    await authenticate(hooks, await tokenFor(1));
    await hooks.onLoadDocument({ documentName: "wf:7", document: new Y.Doc() } as never);
    await hooks.afterUnloadDocument({ documentName: "wf:7" });
    expect(collab.state.meta.has("wf:7")).toBe(false);
    expect(collab.state.latestAuth.has("wf:7")).toBe(false);
    expect(collab.state.rooms.has("wf:7")).toBe(false);
  });
});

it("a writer who authenticates while a read-only load is in flight still gets the live, persistable room", async () => {
  const viewer = await tokenFor(9, "viewer");
  const writer = await tokenFor(2, "writer");
  const content = (live: boolean) => workflow({ operators: [operator(live ? "live-op" : "pinned-op")] });
  let releaseLoad!: () => void;
  const docStore = createMemoryDocStore();
  const slowStore = {
    ...docStore,
    load: async (wid: number) => {
      await new Promise<void>(r => (releaseLoad = r));
      return docStore.load(wid);
    },
  };
  const persisted: string[] = [];
  const collab = createCollabServer({
    texera: {
      getWorkflow: async (wid: number, token: string) => ({
        wid,
        name: token === viewer ? "Pinned" : "Live",
        description: "",
        content: content(token !== viewer),
        readonly: token === viewer,
      }),
      persistWorkflow: async (input: { name: string }) => void persisted.push(input.name),
    } as never,
    docStore: slowStore,
    ledger: createLedger(createMemoryChangeStore()),
    jwtSecret: TEST_SECRET,
    logger: pino({ level: "silent" }),
  });
  await authenticate(collab.hooks, viewer);
  const document = new Y.Doc();
  const loading = collab.hooks.onLoadDocument({ documentName: "wf:7", document } as never);
  const { ctx } = await authenticate(collab.hooks, writer);
  releaseLoad();
  await loading;
  expect(readOperator(document, "live-op")).toBeTruthy();
  addOperator(document, operator("edit"), { x: 0, y: 0 });
  await collab.hooks.onStoreDocument({ documentName: "wf:7", document, lastContext: ctx } as never);
  expect(persisted).toEqual(["Live"]);
});

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import { COLLAB_PATH } from "@texera-v2/protocol";
import pino from "pino";
import WebSocket from "ws";
import * as Y from "yjs";
import { createLedger } from "../ledger/service";
import { createMemoryChangeStore } from "../ledger/store";
import { startCollab } from "./attach";
import { createMemoryDocStore } from "./doc-store";
import { fakeTexera, TEST_SECRET, workflow, operator } from "./fixtures";
import { createCollabServer, type CollabDeps, type CollabServer } from "./server";

/** A running collab server on a random port, with an in-memory Texera, doc store and change store. */
export interface LiveServer {
  url: string;
  texera: ReturnType<typeof fakeTexera>;
  changes: ReturnType<typeof createMemoryChangeStore>;
  collab: CollabServer;
  /** A WebSocket client on `name` (default wf:42), synced once `synced` is true. */
  connect(token: string, name?: string): LiveClient;
  close(): Promise<void>;
}

export interface LiveClient {
  doc: Y.Doc;
  state: { synced: boolean; authFailed: string };
  destroy(): void;
}

export async function startLiveServer(
  opts: { texera?: Parameters<typeof fakeTexera>[0]; onUserChanges?: CollabDeps["onUserChanges"] } = {},
): Promise<LiveServer> {
  const texera = fakeTexera({ content: workflow({ operators: [operator("seed")] }), ...opts.texera });
  const changes = createMemoryChangeStore();
  const collab = createCollabServer({
    texera: texera.client,
    docStore: createMemoryDocStore(),
    ledger: createLedger(changes),
    jwtSecret: TEST_SECRET,
    logger: pino({ level: "silent" }),
    debounceMs: 50,
    maxDebounceMs: 200,
    changeDebounceMs: 20,
    persistRetryDelaysMs: [10],
    onUserChanges: opts.onUserChanges,
  });
  const http: Server = createServer();
  const attached = startCollab(http, collab.hocuspocus);
  await new Promise<void>(r => http.listen(0, "127.0.0.1", r));
  const url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}${COLLAB_PATH}`;

  const clients: LiveClient[] = [];
  const sockets: HocuspocusProviderWebsocket[] = [];
  return {
    url,
    texera,
    changes,
    collab,
    connect(token, name = "wf:42") {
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
      const client: LiveClient = {
        doc,
        state,
        destroy: () => {
          provider.destroy();
          websocketProvider.destroy();
        },
      };
      clients.push(client);
      sockets.push(websocketProvider);
      return client;
    },
    async close() {
      for (const c of clients) c.destroy();
      await attached.close();
      await new Promise<void>(r => http.close(() => r()));
    },
  };
}

/** Polls until `cond` holds, or fails after `timeoutMs`. */
export async function waitFor(cond: () => boolean, timeoutMs = 3000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error("timed out waiting for condition");
    await new Promise(r => setTimeout(r, 20));
  }
}

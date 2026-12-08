import * as Y from "yjs";
import {
  Hocuspocus,
  isTransactionOrigin,
  type onAuthenticatePayload,
  type onChangePayload,
  type onLoadDocumentPayload,
  type onStoreDocumentPayload,
} from "@hocuspocus/server";
import {
  parseCollabRoomName,
  workflowToYDoc,
  yDocToWorkflow,
  type SessionUser,
  type WorkflowContent,
} from "@texera-v2/protocol";
import type { Logger } from "pino";
import { verifyToken } from "../auth/jwt";
import type { TexeraClient } from "../texera/client";
import type { WorkflowDocStore } from "./doc-store";
import { contentHash } from "./hash";
import type { Ledger } from "../ledger/service";

export interface CollabDeps {
  texera: TexeraClient;
  docStore: WorkflowDocStore;
  ledger: Ledger;
  jwtSecret: string;
  logger: Logger;
  /** Hocuspocus debounce for onStoreDocument (ms). Default 2000. */
  debounceMs?: number;
  /** Hocuspocus maxDebounce for onStoreDocument (ms). Default 10000. */
  maxDebounceMs?: number;
  /** Quiet period before a burst of edits is diffed into ledger events (ms). Default 500. */
  changeDebounceMs?: number;
  /** Waits between persist attempts; the length sets the retry count. Default [250, 500, 1000]. */
  persistRetryDelaysMs?: number[];
  /** Called after a batch of user edits was recorded in the ledger. Errors are logged, never thrown. */
  onUserChanges?: (wid: number, user: SessionUser, before: WorkflowContent, after: WorkflowContent) => unknown;
}

/** Who an agent write is made for: the label names the ledger author ("Texera (proposal #4)"). */
export interface AgentContext {
  handle: string;
  name: string;
  label: string;
}

/** Per-connection context set by onAuthenticate (or by a server-side direct connection). */
export interface CollabContext {
  user: SessionUser;
  token: string;
  /** Set only on server-side writes (WorkflowWriter); such edits are recorded as agent changes. */
  agent?: AgentContext;
}

export interface RoomMeta {
  wid: number;
  name: string;
  description: string;
  content: WorkflowContent;
  /**
   * Fetched with a read-only user's token. Texera may serve such users a pinned public copy, so this
   * meta is only a placeholder until a writer authenticates (and is never used to persist).
   */
  fromReadOnly: boolean;
}

/** Server-side state of a room that is loaded in memory. */
export interface Room {
  doc: Y.Doc;
  meta: RoomMeta;
  /** Last snapshot the ledger has seen, so the next diff starts from it. */
  lastContent: WorkflowContent;
  /** Hash of the content last persisted to Texera (or loaded from it). */
  lastPersistedHash: string;
  /** Who made the edits waiting for the ledger flush. */
  pendingUser?: SessionUser;
  /** Doc content right after the most recent change, i.e. before the next one arrives. */
  latestContent: WorkflowContent;
  changeTimer?: ReturnType<typeof setTimeout>;
  /** Serializes ledger writes for this room. */
  ledgerChain: Promise<void>;
}

export interface CollabState {
  /** Workflow metadata fetched by onAuthenticate, keyed by document name (wf:<wid>). */
  meta: Map<string, RoomMeta>;
  rooms: Map<string, Room>;
  /** Most recent authenticated WRITER and token per document name (persist fallback). */
  latestAuth: Map<string, { user: SessionUser; token: string }>;
}

export interface CollabServer {
  hocuspocus: Hocuspocus<CollabContext>;
  hooks: {
    onAuthenticate: (data: onAuthenticatePayload<CollabContext>) => Promise<CollabContext>;
    onLoadDocument: (data: onLoadDocumentPayload<CollabContext>) => Promise<void>;
    onChange: (data: onChangePayload<CollabContext>) => Promise<void>;
    onStoreDocument: (data: onStoreDocumentPayload<CollabContext>) => Promise<void>;
    afterUnloadDocument: (data: { documentName: string }) => Promise<void>;
  };
  state: CollabState;
  /** Writes pending attributed edits of a room to the ledger now. */
  flushLedger: (documentName: string) => Promise<void>;
  /**
   * Makes a room loadable for a server-side direct connection, the same way onAuthenticate does: fetches
   * the workflow with `token` (Texera decides access) and records the writer. Returns readonly = Texera's view.
   */
  authorize: (documentName: string, user: SessionUser, token: string) => Promise<{ readonly: boolean }>;
}

const SEED_ORIGIN = { source: "local", skipStoreHooks: true } as const;

export function createCollabServer(deps: CollabDeps): CollabServer {
  const {
    texera,
    docStore,
    ledger,
    jwtSecret,
    logger,
    changeDebounceMs = 500,
    debounceMs = 2000,
    maxDebounceMs = 10000,
    persistRetryDelaysMs = [250, 500, 1000],
  } = deps;

  const state: CollabState = { meta: new Map(), rooms: new Map(), latestAuth: new Map() };

  function enqueueLedgerWrite(room: Room, work: () => Promise<void>): Promise<void> {
    room.ledgerChain = room.ledgerChain.then(work).catch(err => {
      logger.error({ err, wid: room.meta.wid }, "ledger write failed");
    });
    return room.ledgerChain;
  }

  /** Records the pending user's edits, up to `upTo` (default: the doc as it is now). */
  async function flushLedger(documentName: string, upTo?: WorkflowContent): Promise<void> {
    const room = state.rooms.get(documentName);
    if (!room) return;
    clearTimeout(room.changeTimer);
    room.changeTimer = undefined;
    const user = room.pendingUser;
    if (!user) return;
    room.pendingUser = undefined;
    let current: WorkflowContent;
    try {
      current = upTo ?? yDocToWorkflow(room.doc);
    } catch (err) {
      logger.error({ err, wid: room.meta.wid }, "could not read the workflow doc for the ledger");
      return;
    }
    const before = room.lastContent;
    room.lastContent = current;
    const wid = room.meta.wid;
    await enqueueLedgerWrite(room, async () => {
      await ledger.record(wid, { kind: "user", uid: user.uid, name: user.name }, before, current);
      notifyUserChanges(wid, user, before, current);
    });
  }

  /** Fire-and-forget: the hook may do its own writes, so it must not hold the ledger chain or the collab path. */
  function notifyUserChanges(wid: number, user: SessionUser, before: WorkflowContent, after: WorkflowContent) {
    const hook = deps.onUserChanges;
    if (!hook) return;
    void Promise.resolve()
      .then(() => hook(wid, user, before, after))
      .catch(err => logger.error({ err, wid }, "onUserChanges failed"));
  }

  /** Replaces a room's doc content (used when a writer joins a room seeded from a read-only copy). */
  function reseedRoom(room: Room, meta: RoomMeta) {
    room.doc.transact(() => {
      for (const key of ["operatorIDMap", "operatorLinkMap", "elementPositionMap", "commentBoxMap", "contentMeta"]) {
        const map = room.doc.getMap(key);
        for (const k of [...map.keys()]) map.delete(k);
      }
    }, SEED_ORIGIN);
    workflowToYDoc(meta.content, room.doc, SEED_ORIGIN);
    room.meta = meta;
    room.lastContent = yDocToWorkflow(room.doc);
    room.latestContent = room.lastContent;
    room.lastPersistedHash = contentHash(meta.content);
  }

  async function persistWithRetry(input: Parameters<TexeraClient["persistWorkflow"]>[0], token: string) {
    for (let attempt = 0; ; attempt++) {
      try {
        await texera.persistWorkflow(input, token);
        return;
      } catch (err) {
        if (attempt >= persistRetryDelaysMs.length) throw err;
        await new Promise(resolve => setTimeout(resolve, persistRetryDelaysMs[attempt]));
      }
    }
  }

  /** Shared by onAuthenticate and authorize: fetches the workflow with the caller's token and caches its meta. */
  async function admit(documentName: string, user: SessionUser, token: string): Promise<{ readonly: boolean }> {
    const wid = parseCollabRoomName(documentName);
    if (wid === null) throw new Error(`not a workflow room: ${documentName}`);
    // Throws a TexeraError on 401/403/404, which rejects the connection.
    const wf = await texera.getWorkflow(wid, token);
    const fresh: RoomMeta = {
      wid,
      name: wf.name,
      description: wf.description,
      content: wf.content,
      fromReadOnly: wf.readonly,
    };
    const existing = state.meta.get(documentName);
    if (!existing) {
      state.meta.set(documentName, fresh);
    } else if (existing.fromReadOnly && !wf.readonly) {
      // First writer for a room that only read-only users had opened: their copy may be Texera's
      // pinned public version, so switch to the writer's (live) content. Read-only users cannot
      // have changed the doc, so replacing it loses nothing.
      state.meta.set(documentName, fresh);
      const room = state.rooms.get(documentName);
      if (room) reseedRoom(room, fresh);
    }
    if (!wf.readonly) state.latestAuth.set(documentName, { user, token });
    return { readonly: wf.readonly };
  }

  const hooks: CollabServer["hooks"] = {
    async onAuthenticate(data) {
      const user = await verifyToken(data.token, jwtSecret);
      if (!user) throw new Error("unauthorized: invalid Texera login token");
      const { readonly } = await admit(data.documentName, user, data.token);
      if (readonly) data.connectionConfig.readOnly = true;
      return { user, token: data.token };
    },

    async onLoadDocument(data) {
      const name = data.documentName;
      const meta = state.meta.get(name);
      if (!meta) throw new Error(`room metadata missing for ${name}; authenticate first`);
      const expected = contentHash(meta.content);
      const stored = await docStore.load(meta.wid);
      if (stored && stored.contentHash === expected) {
        Y.applyUpdate(data.document, stored.ystate);
      } else {
        workflowToYDoc(meta.content, data.document, SEED_ORIGIN);
        if (stored) {
          await ledger.append(
            meta.wid,
            { kind: "system" },
            {
              op: "externalReload",
              entityId: null,
              before: null,
              after: { contentHash: expected },
            },
          );
        }
      }
      const room: Room = {
        doc: data.document,
        meta,
        lastContent: yDocToWorkflow(data.document),
        latestContent: yDocToWorkflow(data.document),
        lastPersistedHash: expected,
        ledgerChain: Promise.resolve(),
      };
      state.rooms.set(name, room);
      // A writer may have authenticated while this load was awaiting: switch to their (live) meta.
      const latest = state.meta.get(name);
      if (latest && latest !== meta && meta.fromReadOnly && !latest.fromReadOnly) reseedRoom(room, latest);
    },

    async onChange(data) {
      const room = state.rooms.get(data.documentName);
      if (!room) return;
      const origin = data.transactionOrigin;
      const ctx = (data.connection?.context ?? data.context) as CollabContext | undefined;
      let current: WorkflowContent;
      try {
        current = yDocToWorkflow(data.document);
      } catch (err) {
        logger.warn({ err, wid: room.meta.wid }, "workflow doc is not readable; skipping ledger for this change");
        return;
      }
      // Server-side agent write (WorkflowWriter): recorded at once, attributed to the agent.
      const agent = (origin as { context?: CollabContext } | null | undefined)?.context?.agent;
      if (agent && isTransactionOrigin(origin) && origin.source === "local") {
        if (room.pendingUser) void flushLedger(data.documentName, room.latestContent);
        const before = room.latestContent;
        room.lastContent = current;
        room.latestContent = current;
        const wid = room.meta.wid;
        void enqueueLedgerWrite(room, async () => {
          await ledger.record(wid, { kind: "agent", name: agent.label }, before, current);
        });
        return;
      }
      if (!isTransactionOrigin(origin) || origin.source !== "connection" || !ctx?.user) {
        // Not a client edit: record batched user edits first, then move the baseline without attributing.
        if (room.pendingUser) void flushLedger(data.documentName, room.latestContent);
        room.lastContent = current;
        room.latestContent = current;
        return;
      }
      const pending = room.pendingUser;
      if (pending && pending.uid !== ctx.user.uid) {
        // Another user's edits are still batched: record them up to just before this change.
        void flushLedger(data.documentName, room.latestContent);
      }
      room.latestContent = current;
      room.pendingUser = ctx.user;
      clearTimeout(room.changeTimer);
      room.changeTimer = setTimeout(() => {
        void flushLedger(data.documentName);
      }, changeDebounceMs);
    },

    async onStoreDocument(data) {
      const name = data.documentName;
      const room = state.rooms.get(name);
      if (!room) return;
      const meta = room.meta;
      if (meta.fromReadOnly) return; // nobody with write access has opened it: nothing to persist
      await flushLedger(name);

      let content: WorkflowContent;
      try {
        content = yDocToWorkflow(data.document);
      } catch (err) {
        logger.error({ err, wid: meta.wid }, "workflow doc is not readable; not persisting");
        return;
      }
      const hash = contentHash(content);
      if (hash === room.lastPersistedHash) return;

      const lastContext = data.lastContext as CollabContext | undefined;
      const tokens = [
        ...new Set([lastContext?.token, state.latestAuth.get(name)?.token].filter((t): t is string => !!t)),
      ];
      if (!tokens.length) {
        logger.warn({ wid: meta.wid }, "no token available to persist workflow; skipping");
        return;
      }

      let persisted = false;
      for (const token of tokens) {
        try {
          await persistWithRetry({ wid: meta.wid, name: meta.name, description: meta.description, content }, token);
          persisted = true;
          break;
        } catch (err) {
          logger.warn({ err, wid: meta.wid }, "persist attempt with a collaborator token failed");
        }
      }
      if (!persisted) {
        // Keep the edits: store the Yjs state under the hash Texera still has, so the next load of this
        // room (even after a restart) restores them instead of reseeding from Texera.
        logger.error({ wid: meta.wid }, "persisting workflow to Texera failed; Yjs state kept for recovery");
        try {
          await docStore.save(meta.wid, Y.encodeStateAsUpdate(data.document), room.lastPersistedHash);
        } catch (err) {
          logger.error({ err, wid: meta.wid }, "saving workflow doc state failed");
        }
        return;
      }
      room.lastPersistedHash = hash;
      meta.content = content;

      try {
        await docStore.save(meta.wid, Y.encodeStateAsUpdate(data.document), hash);
      } catch (err) {
        logger.error({ err, wid: meta.wid }, "saving workflow doc state failed");
      }
    },

    async afterUnloadDocument(data) {
      const room = state.rooms.get(data.documentName);
      if (room) clearTimeout(room.changeTimer);
      state.rooms.delete(data.documentName);
      // Drop cached metadata and tokens; the next connection re-authenticates and refetches them.
      state.meta.delete(data.documentName);
      state.latestAuth.delete(data.documentName);
    },
  };

  const hocuspocus = new Hocuspocus<CollabContext>({
    name: "agent-service-v2-collab",
    quiet: true,
    debounce: debounceMs,
    maxDebounce: maxDebounceMs,
    onAuthenticate: hooks.onAuthenticate,
    onLoadDocument: hooks.onLoadDocument,
    onChange: hooks.onChange,
    onStoreDocument: hooks.onStoreDocument,
    afterUnloadDocument: hooks.afterUnloadDocument,
  });

  return { hocuspocus, hooks, state, flushLedger, authorize: (name, user, token) => admit(name, user, token) };
}

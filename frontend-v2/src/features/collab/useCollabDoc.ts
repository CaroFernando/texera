import { HocuspocusProvider } from "@hocuspocus/provider";
import { COLLAB_PATH, collabRoomName, type Point, type PresenceState } from "@texera-v2/protocol";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import * as Y from "yjs";
import { colorFor } from "@/components/ui/avatar-utils";
import { getToken } from "@/lib/session";

export type CollabStatus = "connecting" | "synced" | "denied" | "offline";

export interface Peer extends PresenceState {
  clientId: number;
}

export interface CollabSession {
  doc: Y.Doc;
  status: CollabStatus;
  readOnly: boolean;
  /** Other connected users (not this tab). */
  peers: Peer[];
  setCursor(p: Point | null): void;
  setSelection(ids: string[]): void;
}

/** ws(s)://<same host>/api/v2/collab — the Vite dev proxy forwards it to agent-service-v2. */
export function collabUrl(loc: Pick<Location, "protocol" | "host"> = window.location): string {
  return `${loc.protocol === "https:" ? "wss" : "ws"}://${loc.host}${COLLAB_PATH}`;
}

/** Peers from awareness states, minus our own client, sorted by name. */
export function peersFrom(states: Map<number, unknown>, selfId: number): Peer[] {
  const out: Peer[] = [];
  for (const [clientId, raw] of states) {
    const s = raw as Partial<PresenceState> | undefined;
    if (clientId === selfId || !s?.user) continue;
    out.push({
      clientId,
      user: s.user,
      cursor: s.cursor ?? null,
      selection: s.selection ?? [],
      editing: s.editing ?? null,
    });
  }
  return out.sort((a, b) => a.user.name.localeCompare(b.user.name) || a.clientId - b.clientId);
}

/**
 * Joins the workflow's shared Yjs room on agent-service-v2 (Hocuspocus) with the Texera token.
 * The returned doc is the single source of truth for the canvas and property panel.
 */
export function useCollabDoc(
  wid: number,
  token: string | null,
  user: { uid: number; name: string } | null,
): CollabSession {
  // Doc + provider are created and destroyed together in one effect (safe under StrictMode remounts).
  const [conn, setConn] = useState<{ wid: number; doc: Y.Doc; provider: HocuspocusProvider } | null>(null);
  const [status, setStatus] = useState<CollabStatus>("connecting");
  const [readOnly, setReadOnly] = useState(false);
  const signedIn = token !== null;

  useEffect(() => {
    if (!signedIn) return;
    const doc = new Y.Doc();
    setStatus("connecting");
    setReadOnly(false);
    const p = new HocuspocusProvider({
      url: collabUrl(),
      name: collabRoomName(wid),
      document: doc,
      // A getter, so reconnects after a token refresh/re-login use the current token.
      token: () => getToken() ?? "",
      onAuthenticated: ({ scope }) => setReadOnly(scope === "readonly"),
      onAuthenticationFailed: () => setStatus("denied"),
      onSynced: () => setStatus("synced"),
      onStatus: ({ status: s }) => {
        if (s === "disconnected") setStatus(prev => (prev === "denied" ? prev : "offline"));
      },
    });
    setConn({ wid, doc, provider: p });
    return () => {
      p.destroy();
      doc.destroy();
      setConn(null);
    };
  }, [wid, signedIn]);

  const provider = conn && conn.wid === wid ? conn.provider : null;
  // Until the provider for this workflow exists, render against an empty placeholder doc.
  const placeholder = useMemo(() => new Y.Doc(), []);
  const doc = conn && conn.wid === wid ? conn.doc : placeholder;

  // Publish who we are once the provider exists.
  useEffect(() => {
    if (!provider || !user) return;
    provider.setAwarenessField("user", { uid: user.uid, name: user.name, color: colorFor(user.name) });
    provider.setAwarenessField("selection", []);
  }, [provider, user]);

  const peers = useSyncExternalStore(
    cb => {
      const aw = provider?.awareness;
      if (!aw) return () => {};
      aw.on("change", cb);
      return () => aw.off("change", cb);
    },
    () => peersSnapshot(provider),
  );

  return {
    doc,
    status: provider ? status : "connecting",
    readOnly,
    peers,
    setCursor: p => provider?.setAwarenessField("cursor", p),
    setSelection: ids => provider?.setAwarenessField("selection", ids),
  };
}

// useSyncExternalStore needs a stable snapshot between changes: cache per provider + awareness clock.
const cache = new WeakMap<HocuspocusProvider, { key: string; peers: Peer[] }>();
const EMPTY: Peer[] = [];
function peersSnapshot(provider: HocuspocusProvider | null): Peer[] {
  const aw = provider?.awareness;
  if (!provider || !aw) return EMPTY;
  const states = aw.getStates();
  const key = JSON.stringify([...states.entries()].filter(([id]) => id !== aw.clientID));
  const hit = cache.get(provider);
  if (hit && hit.key === key) return hit.peers;
  const peers = peersFrom(states, aw.clientID);
  cache.set(provider, { key, peers });
  return peers;
}

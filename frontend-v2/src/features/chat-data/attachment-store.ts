import { fetchAttachmentBlob } from "@/lib/api/attachments";
import { useSession } from "@/lib/session";

/** What an image component needs: a displayable object URL, or the reason it could not load. */
export interface AttachmentUrlState {
  url: string | null;
  loading: boolean;
  error: Error | null;
}

/** Bytes of an image nobody shows are kept this long, so a re-mount does not download them again. */
export const ATTACHMENT_GRACE_MS = 30_000;
/** Most unreferenced images whose bytes are kept; the least recently released go first. */
export const MAX_IDLE_ATTACHMENTS = 50;

const IDLE: AttachmentUrlState = { url: null, loading: false, error: null };

interface Entry {
  id: string;
  /** Components currently showing the image. */
  refs: number;
  /** Object URL, alive only while refs > 0. */
  url: string | null;
  /** The fetched bytes; dropped after the grace period or by the LRU cap once nothing shows the image. */
  blob: Blob | null;
  pending: boolean;
  state: AttachmentUrlState;
  listeners: Set<() => void>;
  evictTimer: ReturnType<typeof setTimeout> | null;
}

const entries = new Map<string, Entry>();
/** Entries with no holder that still keep bytes, least recently released first. */
const idle = new Map<string, Entry>();

function entryFor(id: string): Entry {
  let entry = entries.get(id);
  if (!entry) {
    entry = {
      id,
      refs: 0,
      url: null,
      blob: null,
      pending: false,
      state: IDLE,
      listeners: new Set(),
      evictTimer: null,
    };
    entries.set(id, entry);
  }
  return entry;
}

function setState(entry: Entry, state: AttachmentUrlState): void {
  entry.state = state;
  for (const listener of entry.listeners) listener();
}

/** Someone holds the image again: its bytes are no longer eviction candidates. */
function markActive(entry: Entry): void {
  if (entry.evictTimer !== null) clearTimeout(entry.evictTimer);
  entry.evictTimer = null;
  idle.delete(entry.id);
}

/** Nobody holds the image: keep its bytes for the grace period, subject to the LRU cap. */
function markIdle(entry: Entry): void {
  markActive(entry);
  if (entry.blob === null) return;
  idle.set(entry.id, entry);
  entry.evictTimer = setTimeout(() => evict(entry), ATTACHMENT_GRACE_MS);
  while (idle.size > MAX_IDLE_ATTACHMENTS) {
    const oldest = idle.values().next().value;
    if (oldest === undefined) break;
    evict(oldest);
  }
}

/** Drops the bytes of an unreferenced image. The entry goes too when no component is listening. */
function evict(entry: Entry): void {
  if (entry.refs > 0) return;
  markActive(entry);
  entry.blob = null;
  if (entry.listeners.size === 0 && !entry.pending) entries.delete(entry.id);
}

/** Makes the object URL and fetches the bytes, only while someone holds the image. One fetch per id. */
function ensureUrl(entry: Entry): void {
  if (entry.url !== null || entry.refs === 0) return;
  if (entry.blob !== null) {
    entry.url = URL.createObjectURL(entry.blob);
    setState(entry, { url: entry.url, loading: false, error: null });
    return;
  }
  if (entry.pending) return;
  entry.pending = true;
  setState(entry, { url: null, loading: true, error: null });
  fetchAttachmentBlob(entry.id).then(
    blob => {
      entry.pending = false;
      // A reset during the download dropped this entry; its bytes belong to nobody now.
      if (entries.get(entry.id) !== entry) return;
      entry.blob = blob;
      if (entry.refs > 0) {
        ensureUrl(entry);
      } else {
        setState(entry, IDLE);
        markIdle(entry);
      }
    },
    (error: unknown) => {
      entry.pending = false;
      if (entries.get(entry.id) !== entry) return;
      setState(entry, { url: null, loading: false, error: error instanceof Error ? error : new Error(String(error)) });
    },
  );
}

/**
 * Holds the image of an attachment for one user. The first holder starts the download; the object
 * URL is revoked when the last holder releases it, and the bytes are kept for a short grace period.
 * Returns the release function.
 */
export function acquireAttachmentUrl(id: string): () => void {
  const entry = entryFor(id);
  entry.refs += 1;
  markActive(entry);
  ensureUrl(entry);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    entry.refs -= 1;
    if (entry.refs > 0) return;
    if (entry.url !== null) {
      URL.revokeObjectURL(entry.url);
      entry.url = null;
      setState(entry, IDLE);
    }
    markIdle(entry);
  };
}

/** Notifies `listener` whenever the attachment's state changes. Returns the unsubscribe function. */
export function subscribeAttachment(id: string, listener: () => void): () => void {
  const entry = entryFor(id);
  entry.listeners.add(listener);
  return () => {
    entry.listeners.delete(listener);
  };
}

/** Current state of an attachment (a stable object until it changes). */
export function getAttachmentState(id: string): AttachmentUrlState {
  return entryFor(id).state;
}

/**
 * Drops every image: revokes the object URLs, forgets the bytes and tells the holders they are empty.
 * Runs on sign-out, so one user's images never outlive their session.
 */
export function resetAttachmentStore(): void {
  for (const entry of entries.values()) {
    markActive(entry);
    if (entry.url !== null) {
      URL.revokeObjectURL(entry.url);
      entry.url = null;
    }
    entry.blob = null;
    setState(entry, IDLE);
  }
  entries.clear();
  idle.clear();
}

// Sign-out drops every image, so the next user never sees them. The subscription lives here, so the
// session module does not need to know about attachments.
useSession.subscribe((state, previous) => {
  if (previous.token !== null && state.token === null) resetAttachmentStore();
});

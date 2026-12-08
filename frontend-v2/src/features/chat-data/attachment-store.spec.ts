import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSession } from "@/lib/session";
import { makeToken } from "@/lib/test-utils";
import {
  ATTACHMENT_GRACE_MS,
  MAX_IDLE_ATTACHMENTS,
  acquireAttachmentUrl,
  getAttachmentState,
  resetAttachmentStore,
  subscribeAttachment,
} from "./attachment-store";

let urlCount = 0;
const createObjectURL = vi.fn(() => `blob:test-${++urlCount}`);
const revokeObjectURL = vi.fn();
const originalCreate = URL.createObjectURL;
const originalRevoke = URL.revokeObjectURL;

/** Resolves a pending fetch: returns the deferred so a test can settle it. */
function deferredFetch() {
  let resolve!: (res: Response) => void;
  let reject!: (err: Error) => void;
  const fn = vi.fn(
    () =>
      new Promise<Response>((res, rej) => {
        resolve = res;
        reject = rej;
      }),
  );
  vi.stubGlobal("fetch", fn);
  return {
    fn,
    resolve: (body: Blob) => resolve(new Response(body, { status: 200 })),
    reject: (err: Error) => reject(err),
  };
}

const flush = () => new Promise(r => setTimeout(r, 0));

beforeEach(() => {
  urlCount = 0;
  createObjectURL.mockClear();
  revokeObjectURL.mockClear();
  URL.createObjectURL = createObjectURL as unknown as typeof URL.createObjectURL;
  URL.revokeObjectURL = revokeObjectURL;
  resetAttachmentStore();
});

afterEach(() => {
  vi.useRealTimers();
  resetAttachmentStore();
  URL.createObjectURL = originalCreate;
  URL.revokeObjectURL = originalRevoke;
});

describe("attachment store", () => {
  it("fetches once for several holders and shares one object URL", async () => {
    const { fn, resolve } = deferredFetch();
    const releaseA = acquireAttachmentUrl("a1");
    const releaseB = acquireAttachmentUrl("a1");
    expect(getAttachmentState("a1")).toMatchObject({ url: null, loading: true });

    resolve(new Blob(["png"], { type: "image/png" }));
    await flush();

    expect(fn).toHaveBeenCalledTimes(1);
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(getAttachmentState("a1")).toEqual({ url: "blob:test-1", loading: false, error: null });
    releaseA();
    releaseB();
  });

  it("revokes the URL only when the last holder releases it", async () => {
    const { resolve } = deferredFetch();
    const releaseA = acquireAttachmentUrl("a1");
    const releaseB = acquireAttachmentUrl("a1");
    resolve(new Blob(["png"]));
    await flush();

    releaseA();
    expect(revokeObjectURL).not.toHaveBeenCalled();
    expect(getAttachmentState("a1").url).toBe("blob:test-1");

    releaseB();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:test-1");
    expect(getAttachmentState("a1")).toEqual({ url: null, loading: false, error: null });
  });

  it("creates a fresh URL from the kept bytes when shown again, without refetching", async () => {
    const { fn, resolve } = deferredFetch();
    const first = acquireAttachmentUrl("a1");
    resolve(new Blob(["png"]));
    await flush();
    first();

    const second = acquireAttachmentUrl("a1");
    expect(getAttachmentState("a1").url).toBe("blob:test-2");
    expect(fn).toHaveBeenCalledTimes(1);
    second();
  });

  it("releases without creating a URL when the bytes arrive after everyone let go", async () => {
    const { resolve } = deferredFetch();
    const release = acquireAttachmentUrl("a1");
    release();
    resolve(new Blob(["png"]));
    await flush();
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(getAttachmentState("a1")).toEqual({ url: null, loading: false, error: null });
  });

  it("reports a failed fetch and retries on the next acquire", async () => {
    const { fn, reject, resolve } = deferredFetch();
    const first = acquireAttachmentUrl("a1");
    reject(new Error("boom"));
    await flush();
    expect(getAttachmentState("a1")).toMatchObject({ url: null, loading: false, error: { code: "network_error" } });
    first();

    const second = acquireAttachmentUrl("a1");
    expect(fn).toHaveBeenCalledTimes(2);
    resolve(new Blob(["png"]));
    await flush();
    expect(getAttachmentState("a1").url).toBe("blob:test-1");
    second();
  });

  it("notifies subscribers on every change, and stops after unsubscribe", async () => {
    const { resolve } = deferredFetch();
    const listener = vi.fn();
    const unsubscribe = subscribeAttachment("a1", listener);
    const release = acquireAttachmentUrl("a1");
    expect(listener).toHaveBeenCalled();
    resolve(new Blob(["png"]));
    await flush();
    const calls = listener.mock.calls.length;
    unsubscribe();
    release();
    expect(listener.mock.calls.length).toBe(calls);
  });

  it("calling a release twice is harmless", async () => {
    const { resolve } = deferredFetch();
    const release = acquireAttachmentUrl("a1");
    resolve(new Blob(["png"]));
    await flush();
    release();
    release();
    expect(revokeObjectURL).toHaveBeenCalledTimes(1);
  });
});

/** Lets pending fetch and blob promises settle when timers are faked. */
const settleFake = () => vi.advanceTimersByTimeAsync(0);

describe("attachment store retention", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });

  it("keeps the bytes for the grace period after the last release, so a re-mount does not refetch", async () => {
    const { fn, resolve } = deferredFetch();
    const release = acquireAttachmentUrl("a1");
    resolve(new Blob(["png"]));
    await settleFake();
    release();

    await vi.advanceTimersByTimeAsync(ATTACHMENT_GRACE_MS - 1000);
    const again = acquireAttachmentUrl("a1");
    expect(fn).toHaveBeenCalledTimes(1);
    expect(getAttachmentState("a1").url).toBe("blob:test-2");
    again();
  });

  it("drops the bytes after the grace period, so the next show downloads again", async () => {
    const { fn, resolve } = deferredFetch();
    const release = acquireAttachmentUrl("a1");
    resolve(new Blob(["png"]));
    await settleFake();
    release();

    await vi.advanceTimersByTimeAsync(ATTACHMENT_GRACE_MS);
    deferredFetch();
    const again = acquireAttachmentUrl("a1");
    expect(fn).toHaveBeenCalledTimes(1);
    expect(getAttachmentState("a1")).toEqual({ url: null, loading: true, error: null });
    again();
  });

  it("caps the unreferenced bytes at MAX_IDLE_ATTACHMENTS, dropping the least recently released first", async () => {
    let fetches = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        fetches += 1;
        return new Response(new Blob(["png"]), { status: 200 });
      }),
    );
    for (let i = 0; i <= MAX_IDLE_ATTACHMENTS; i++) {
      const release = acquireAttachmentUrl(`img-${i}`);
      await settleFake();
      release();
    }
    expect(fetches).toBe(MAX_IDLE_ATTACHMENTS + 1);

    // img-0 was the oldest unreferenced image: its bytes are gone, so showing it downloads again.
    const first = acquireAttachmentUrl("img-0");
    await settleFake();
    expect(fetches).toBe(MAX_IDLE_ATTACHMENTS + 2);
    first();

    // The most recent one is still cached.
    const last = acquireAttachmentUrl(`img-${MAX_IDLE_ATTACHMENTS}`);
    await settleFake();
    expect(fetches).toBe(MAX_IDLE_ATTACHMENTS + 2);
    last();
  });
});

describe("sign-out", () => {
  it("drops every image when the user signs out, and holders see nothing", async () => {
    useSession.getState().signIn(makeToken({ userId: 1, sub: "me", exp: Math.floor(Date.now() / 1000) + 600 }));
    const { resolve } = deferredFetch();
    const listener = vi.fn();
    subscribeAttachment("a1", listener);
    const release = acquireAttachmentUrl("a1");
    resolve(new Blob(["png"]));
    await flush();
    expect(getAttachmentState("a1").url).toBe("blob:test-1");

    useSession.getState().signOut();

    expect(revokeObjectURL).toHaveBeenCalledWith("blob:test-1");
    expect(getAttachmentState("a1")).toEqual({ url: null, loading: false, error: null });
    expect(listener).toHaveBeenLastCalledWith();
    // Releasing after the reset is harmless: the URL was already revoked.
    release();
    expect(revokeObjectURL).toHaveBeenCalledTimes(1);
  });

  it("does not reset when a token is only replaced while signed in", async () => {
    useSession.getState().signIn(makeToken({ userId: 1, sub: "me", exp: Math.floor(Date.now() / 1000) + 600 }));
    const { resolve } = deferredFetch();
    const release = acquireAttachmentUrl("a1");
    resolve(new Blob(["png"]));
    await flush();
    useSession.getState().signIn(makeToken({ userId: 2, sub: "ana", exp: Math.floor(Date.now() / 1000) + 600 }));
    expect(revokeObjectURL).not.toHaveBeenCalled();
    release();
    useSession.getState().signOut();
  });
});

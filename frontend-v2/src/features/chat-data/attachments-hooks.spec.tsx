import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetAttachmentStore } from "./attachment-store";
import { useAttachmentUrl, useChatImageResolver, useUploadAttachment } from "./attachments-hooks";

const ATTACHMENT = {
  id: "11111111-1111-4111-8111-111111111111",
  chatId: "c1",
  mediaType: "image/png",
  size: 3,
  name: null,
  width: 640,
  height: 480,
  createdAt: "2026-01-01T00:00:00.000Z",
};

let urlCount = 0;
const createObjectURL = vi.fn(() => `blob:hook-${++urlCount}`);
const revokeObjectURL = vi.fn();
const originalCreate = URL.createObjectURL;
const originalRevoke = URL.revokeObjectURL;

function wrapperFor(client: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

function imageFetch() {
  const fn = vi.fn(async () => new Response(new Blob(["png"], { type: "image/png" }), { status: 200 }));
  vi.stubGlobal("fetch", fn);
  return fn;
}

beforeEach(() => {
  urlCount = 0;
  createObjectURL.mockClear();
  revokeObjectURL.mockClear();
  URL.createObjectURL = createObjectURL as unknown as typeof URL.createObjectURL;
  URL.revokeObjectURL = revokeObjectURL;
  resetAttachmentStore();
});

afterEach(() => {
  resetAttachmentStore();
  URL.createObjectURL = originalCreate;
  URL.revokeObjectURL = originalRevoke;
});

describe("useUploadAttachment", () => {
  it("uploads and resolves to the id and size of the image", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(ATTACHMENT), { status: 201 })),
    );
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    const { result } = renderHook(() => useUploadAttachment("c1"), { wrapper: wrapperFor(client) });

    let uploaded: unknown;
    await act(async () => {
      uploaded = await result.current.mutateAsync(new File([new Uint8Array(3)], "shot.png", { type: "image/png" }));
    });

    expect(uploaded).toEqual({ attachmentId: ATTACHMENT.id, width: 640, height: 480 });
  });

  it("rejects an unsupported file without a request", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    const { result } = renderHook(() => useUploadAttachment("c1"), { wrapper: wrapperFor(client) });
    await act(async () => {
      await expect(result.current.mutateAsync(new File(["x"], "a.txt", { type: "text/plain" }))).rejects.toMatchObject({
        status: 415,
      });
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("useAttachmentUrl", () => {
  it("shows loading, then the image; revokes it on unmount", async () => {
    const fetchMock = imageFetch();
    const { result, unmount } = renderHook(() => useAttachmentUrl(ATTACHMENT.id));

    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.url).toBe("blob:hook-1"));
    expect(result.current.loading).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:hook-1");
  });

  it("shares one download between two components and revokes after both unmount", async () => {
    const fetchMock = imageFetch();
    const first = renderHook(() => useAttachmentUrl(ATTACHMENT.id));
    const second = renderHook(() => useAttachmentUrl(ATTACHMENT.id));
    await waitFor(() => expect(second.result.current.url).toBe("blob:hook-1"));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    first.unmount();
    expect(revokeObjectURL).not.toHaveBeenCalled();
    second.unmount();
    expect(revokeObjectURL).toHaveBeenCalledTimes(1);
  });

  it("is idle without an attachment id", () => {
    const fetchMock = imageFetch();
    const { result } = renderHook(() => useAttachmentUrl(null));
    expect(result.current).toEqual({ url: null, loading: false, error: null });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("useChatImageResolver", () => {
  it("resolves an image in the chat's shape, and releases everything on unmount", async () => {
    imageFetch();
    const { result, unmount } = renderHook(() => {
      const resolveImage = useChatImageResolver();
      return { resolveImage };
    });

    const first = result.current.resolveImage(ATTACHMENT.id);
    expect(first).toEqual({ url: null, loading: true, error: null });

    await waitFor(() => expect(result.current.resolveImage(ATTACHMENT.id).url).toBe("blob:hook-1"));
    expect(createObjectURL).toHaveBeenCalledTimes(1);

    unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:hook-1");
  });

  it("returns the same resolver across renders", () => {
    imageFetch();
    const { result, rerender } = renderHook(() => useChatImageResolver());
    const before = result.current;
    rerender();
    expect(result.current).toBe(before);
  });
});

describe("useChatImageResolver downloads", () => {
  it("does not download during the render that asks for the image", async () => {
    const fetchMock = imageFetch();
    let fetchesDuringRender = -1;
    const { result } = renderHook(() => {
      const resolveImage = useChatImageResolver();
      const state = resolveImage(ATTACHMENT.id);
      fetchesDuringRender = fetchMock.mock.calls.length;
      return state;
    });
    expect(fetchesDuringRender).toBe(0);
    expect(result.current).toEqual({ url: null, loading: true, error: null });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  });

  it("holds images that were asked for before the host finished mounting", async () => {
    const fetchMock = imageFetch();
    const { result } = renderHook(() => useChatImageResolver());
    result.current(ATTACHMENT.id);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(result.current(ATTACHMENT.id).url).toBe("blob:hook-1"));
  });
});

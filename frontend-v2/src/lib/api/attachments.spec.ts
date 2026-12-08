import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSession } from "../session";
import { jsonResponse, makeToken } from "../test-utils";
import { ApiError } from "./client";
import { fetchAttachmentBlob, uploadAttachment } from "./attachments";

const CHAT = "c1";
const ATTACHMENT = {
  id: "11111111-1111-4111-8111-111111111111",
  chatId: CHAT,
  mediaType: "image/png",
  size: 3,
  name: "shot.png",
  width: 640,
  height: 480,
  createdAt: "2026-01-01T00:00:00.000Z",
};

function png(size = 3): File {
  return new File([new Uint8Array(size)], "shot.png", { type: "image/png" });
}

function stubFetch(response: Response) {
  const fn = vi.fn(async () => response.clone());
  vi.stubGlobal("fetch", fn);
  return fn;
}

function call(fn: ReturnType<typeof stubFetch>) {
  return fn.mock.calls[0] as unknown as [string, RequestInit];
}

describe("uploadAttachment", () => {
  beforeEach(() => {
    useSession.getState().signOut();
  });

  it("POSTs the raw bytes with the file's type and name, and returns the attachment", async () => {
    useSession.getState().signIn(makeToken({ userId: 1, sub: "me", exp: Math.floor(Date.now() / 1000) + 600 }));
    const fetchMock = stubFetch(jsonResponse(ATTACHMENT, 201));

    const attachment = await uploadAttachment(CHAT, png());

    const [path, init] = call(fetchMock);
    expect(path).toBe("/api/v2/chats/c1/attachments?name=shot.png");
    expect(init.method).toBe("POST");
    expect((init.headers as Headers).get("Content-Type")).toBe("image/png");
    expect((init.headers as Headers).get("Authorization")).toMatch(/^Bearer /);
    expect(init.body).toBeInstanceOf(File);
    expect(attachment).toEqual(ATTACHMENT);
  });

  it("omits the name query when the file has no name", async () => {
    const fetchMock = stubFetch(jsonResponse(ATTACHMENT, 201));
    await uploadAttachment(CHAT, new Blob([new Uint8Array(2)], { type: "image/webp" }));
    expect(call(fetchMock)[0]).toBe("/api/v2/chats/c1/attachments");
  });

  it("rejects an unsupported type before sending anything", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const pdf = new File([new Uint8Array(2)], "a.pdf", { type: "application/pdf" });
    await expect(uploadAttachment(CHAT, pdf)).rejects.toMatchObject({ status: 415, code: "unsupported_media_type" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects an image over 5 MiB before sending anything", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const big = new File([new Uint8Array(5 * 1024 * 1024 + 1)], "big.png", { type: "image/png" });
    await expect(uploadAttachment(CHAT, big)).rejects.toMatchObject({ status: 413, code: "too_large" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("surfaces a server 413 with the server's message and code", async () => {
    stubFetch(jsonResponse({ error: { code: "too_large", message: "Too big for the store" } }, 413));
    const error = await uploadAttachment(CHAT, png()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 413, message: "Too big for the store", code: "too_large" });
  });

  it("surfaces a server 415 without an envelope using the status text", async () => {
    stubFetch(new Response("nope", { status: 415, statusText: "Unsupported Media Type" }));
    await expect(uploadAttachment(CHAT, png())).rejects.toMatchObject({
      status: 415,
      message: "Unsupported Media Type",
    });
  });

  it("rejects a malformed attachment response with invalid_response", async () => {
    stubFetch(jsonResponse({ id: "not-a-uuid" }, 201));
    await expect(uploadAttachment(CHAT, png())).rejects.toMatchObject({ code: "invalid_response" });
  });

  it("reports an unreachable server as network_error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new TypeError("offline"))),
    );
    await expect(uploadAttachment(CHAT, png())).rejects.toMatchObject({ status: 0, code: "network_error" });
  });
});

describe("fetchAttachmentBlob", () => {
  it("GETs the bytes with the bearer token and returns them as a blob", async () => {
    useSession.getState().signIn(makeToken({ userId: 1, sub: "me", exp: Math.floor(Date.now() / 1000) + 600 }));
    const fetchMock = stubFetch(
      new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "Content-Type": "image/png" } }),
    );
    const blob = await fetchAttachmentBlob(ATTACHMENT.id);
    const [path, init] = call(fetchMock);
    expect(path).toBe(`/api/v2/attachments/${ATTACHMENT.id}`);
    expect(init.method).toBeUndefined();
    expect((init.headers as Headers).get("Authorization")).toMatch(/^Bearer /);
    expect(blob.size).toBe(3);
    useSession.getState().signOut();
  });

  it("throws on a 404", async () => {
    stubFetch(jsonResponse({ error: { code: "not_found", message: "No such attachment" } }, 404));
    await expect(fetchAttachmentBlob("missing")).rejects.toMatchObject({ status: 404, message: "No such attachment" });
  });
});

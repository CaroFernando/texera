import { describe, expect, it } from "vitest";
import { MAX_ATTACHMENT_BYTES } from "@texera-v2/protocol";
import { tokenFor, TEST_SECRET } from "../collab/fixtures";
import { AccessError, type AccessChecker } from "../chat/access";
import type { ChatRepo } from "../chat/repo";
import { createMemoryAttachmentRepo } from "./repo";
import { createAttachmentService } from "./service";
import { attachmentRoutes } from "./routes";
import { imageSize, sniffMediaType } from "./sniff";

const CHAT = "11111111-1111-4111-8111-111111111111";
/** A private chat (spec 11) owned by uid 1; uid 3 has workflow access but is not its owner. */
const PRIVATE_CHAT = "33333333-3333-4333-8333-333333333333";
// The test user with uid 2 has no access to the chat.

/** A PNG header (signature and IHDR) of the given size. */
function pngBytes(width: number, height: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 0);
  const view = new DataView(b.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return b;
}

const jpegBytes = (width: number, height: number) =>
  new Uint8Array([
    0xff,
    0xd8,
    0xff,
    0xc0,
    0x00,
    0x11,
    0x08,
    height >> 8,
    height & 255,
    width >> 8,
    width & 255,
    3,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
  ]);

const gifBytes = (width: number, height: number) =>
  new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, width & 255, width >> 8, height & 255, height >> 8, 0, 0]);

describe("image sniffing", () => {
  it("recognises PNG, JPEG, GIF and WebP by their leading bytes", () => {
    expect(sniffMediaType(pngBytes(1, 1))).toBe("image/png");
    expect(sniffMediaType(jpegBytes(1, 1))).toBe("image/jpeg");
    expect(sniffMediaType(gifBytes(1, 1))).toBe("image/gif");
    const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0, 0, 0, 0]);
    expect(sniffMediaType(webp)).toBe("image/webp");
    expect(sniffMediaType(new Uint8Array([1, 2, 3]))).toBeNull();
  });

  it("reads the pixel size of PNG, JPEG and GIF headers; WebP is null", () => {
    expect(imageSize(pngBytes(640, 480), "image/png")).toEqual({ width: 640, height: 480 });
    expect(imageSize(jpegBytes(300, 200), "image/jpeg")).toEqual({ width: 300, height: 200 });
    expect(imageSize(gifBytes(120, 90), "image/gif")).toEqual({ width: 120, height: 90 });
    expect(imageSize(new Uint8Array(20), "image/webp")).toBeNull();
  });
});

async function setup(opts: { chatExists?: boolean } = {}) {
  const repo = createMemoryAttachmentRepo();
  const chats: Pick<ChatRepo, "getChat"> = {
    async getChat(id) {
      if (id === PRIVATE_CHAT) {
        return {
          id,
          wid: 42,
          title: "You + Texera",
          createdAt: new Date(),
          archivedAt: null,
          visibility: "private",
          ownerUid: 1,
        };
      }
      if (id !== CHAT || opts.chatExists === false) return null;
      return {
        id,
        wid: 42,
        title: "general",
        createdAt: new Date(),
        archivedAt: null,
        visibility: "group",
        ownerUid: null,
      };
    },
  } as Pick<ChatRepo, "getChat">;
  const access: AccessChecker = {
    async check(user) {
      if (user.uid === 2) throw new AccessError(403, "no access");
      return { readonly: false };
    },
  };
  const service = createAttachmentService({ repo, chats, access });
  const app = attachmentRoutes({ jwtSecret: TEST_SECRET, service });
  const token = await tokenFor(1, "ana");
  const post = (path: string, body: Uint8Array, contentType: string, auth = token) =>
    app.request(path, {
      method: "POST",
      headers: { "Content-Type": contentType, Authorization: `Bearer ${auth}` },
      body: body as unknown as RequestInit["body"],
    });
  return { service, app, token, post, repo };
}

describe("attachment routes", () => {
  it("POST stores a PNG and answers 201 with its size", async () => {
    const { post, token } = await setup();
    const res = await post(`/api/v2/chats/${CHAT}/attachments?name=plot.png`, pngBytes(64, 32), "image/png", token);
    expect(res.status).toBe(201);
    const body = (await res.json()) as { mediaType: string; size: number; width: number; height: number; name: string };
    expect(body).toMatchObject({ mediaType: "image/png", size: 33, width: 64, height: 32, name: "plot.png" });
  });

  it("POST answers 415 for an unsupported type and for bytes that are not the declared image", async () => {
    const { post, token } = await setup();
    expect((await post(`/api/v2/chats/${CHAT}/attachments`, pngBytes(1, 1), "text/plain", token)).status).toBe(415);
    expect((await post(`/api/v2/chats/${CHAT}/attachments`, jpegBytes(1, 1), "image/png", token)).status).toBe(415);
  });

  it("POST answers 413 for images over 5 MiB", async () => {
    const { post, token } = await setup();
    const big = new Uint8Array(MAX_ATTACHMENT_BYTES + 1);
    big.set(pngBytes(1, 1).subarray(0, 8), 0);
    expect((await post(`/api/v2/chats/${CHAT}/attachments`, big, "image/png", token)).status).toBe(413);
  });

  it("POST answers 403 without chat access and 404 for an unknown chat or a bad id", async () => {
    const { post } = await setup();
    expect(
      (await post(`/api/v2/chats/${CHAT}/attachments`, pngBytes(1, 1), "image/png", await tokenFor(2, "ben"))).status,
    ).toBe(403);
    const { post: postUnknown, token } = await setup({ chatExists: false });
    expect((await postUnknown(`/api/v2/chats/${CHAT}/attachments`, pngBytes(1, 1), "image/png", token)).status).toBe(
      404,
    );
    expect((await post("/api/v2/chats/not-a-uuid/attachments", pngBytes(1, 1), "image/png")).status).toBe(404);
  });

  it("GET returns the bytes with their Content-Type; unknown ids are 404", async () => {
    const { app, post, token } = await setup();
    const created = (await (
      await post(`/api/v2/chats/${CHAT}/attachments`, pngBytes(2, 2), "image/png", token)
    ).json()) as {
      id: string;
    };
    const res = await app.request(`/api/v2/attachments/${created.id}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/png");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(pngBytes(2, 2));
    const missing = await app.request("/api/v2/attachments/99999999-9999-4999-8999-999999999999", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(missing.status).toBe(404);
  });

  it("GET is 403 for someone without access to the chat", async () => {
    const { app, post, token } = await setup();
    const created = (await (
      await post(`/api/v2/chats/${CHAT}/attachments`, pngBytes(2, 2), "image/png", token)
    ).json()) as {
      id: string;
    };
    const res = await app.request(`/api/v2/attachments/${created.id}`, {
      headers: { Authorization: `Bearer ${await tokenFor(2, "ben")}` },
    });
    expect(res.status).toBe(403);
  });

  it("the port's create stores agent images with no uploader and read returns them", async () => {
    const { service } = await setup();
    const made = await service.create({
      chatId: CHAT,
      bytes: pngBytes(3, 3),
      mediaType: "image/png",
      name: "chart",
      width: 900,
      height: 560,
    });
    expect(made).toMatchObject({ mediaType: "image/png", width: 900, height: 560, name: "chart" });
    expect((await service.read(made.id, CHAT))?.mediaType).toBe("image/png");
    expect(await service.read(made.id, "22222222-2222-4222-8222-222222222222")).toBeNull();
  });

  it("a chunked upload over the limit is cut off with 413 even without a Content-Length", async () => {
    const { app, token } = await setup();
    const half = new Uint8Array(MAX_ATTACHMENT_BYTES / 2 + 10);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(half);
        controller.enqueue(half);
        controller.close();
      },
    });
    const res = await app.request(`/api/v2/chats/${CHAT}/attachments`, {
      method: "POST",
      headers: { "Content-Type": "image/png", Authorization: `Bearer ${token}` },
      body: stream,
      duplex: "half",
    } as RequestInit);
    expect(res.status).toBe(413);
  });
});

describe("attachments: serving, per-chat caps, retention", () => {
  it("GET serves the image inline with nosniff and a safe file name", async () => {
    const { app, post, token } = await setup();
    const created = (await (
      await post(`/api/v2/chats/${CHAT}/attachments?name=my%20plot%3C%3E.png`, pngBytes(2, 2), "image/png", token)
    ).json()) as { id: string };
    const res = await app.request(`/api/v2/attachments/${created.id}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Content-Disposition")).toBe('inline; filename="my_plot_.png"');
  });

  it("a chat with 200 images refuses another with 413 'This chat has too many images'", async () => {
    const { post, token, repo } = await setup();
    for (let i = 0; i < 200; i++) {
      await repo.insert({
        chatId: CHAT,
        mediaType: "image/png",
        size: 1,
        name: null,
        width: null,
        height: null,
        createdByUid: 1,
        createdAt: new Date(),
        bytes: new Uint8Array([1]),
      });
    }
    const res = await post(`/api/v2/chats/${CHAT}/attachments`, pngBytes(1, 1), "image/png", token);
    expect(res.status).toBe(413);
    expect(((await res.json()) as { message: string }).message).toBe("This chat has too many images");
  });

  it("a chat over 200 MB refuses another image", async () => {
    const { post, token, repo } = await setup();
    await repo.insert({
      chatId: CHAT,
      mediaType: "image/png",
      size: 200 * 1024 * 1024,
      name: null,
      width: null,
      height: null,
      createdByUid: 1,
      createdAt: new Date(),
      bytes: new Uint8Array([1]),
    });
    expect((await post(`/api/v2/chats/${CHAT}/attachments`, pngBytes(1, 1), "image/png", token)).status).toBe(413);
  });

  it("purgeOldAttachments deletes images older than 90 days and keeps the recent ones", async () => {
    const { service, repo } = await setup();
    const old = new Date(Date.now() - 91 * 24 * 60 * 60 * 1000);
    await repo.insert({
      chatId: CHAT,
      mediaType: "image/png",
      size: 1,
      name: null,
      width: null,
      height: null,
      createdByUid: 1,
      createdAt: old,
      bytes: new Uint8Array([1]),
    });
    const recent = await repo.insert({
      chatId: CHAT,
      mediaType: "image/png",
      size: 1,
      name: null,
      width: null,
      height: null,
      createdByUid: 1,
      createdAt: new Date(),
      bytes: new Uint8Array([1]),
    });
    expect(await service.purgeOldAttachments()).toBe(1);
    expect(await repo.get(recent.id)).not.toBeNull();
  });
});

describe("attachments of a private chat", () => {
  it("lets the owner upload and read, and answers 404 to another member with access", async () => {
    const { app, post, token, repo } = await setup();
    const ownerUpload = await post(`/api/v2/chats/${PRIVATE_CHAT}/attachments`, pngBytes(2, 2), "image/png", token);
    expect(ownerUpload.status).toBe(201);
    const created = (await ownerUpload.json()) as { id: string };

    const other = await tokenFor(3, "cara");
    const denied = await post(`/api/v2/chats/${PRIVATE_CHAT}/attachments`, pngBytes(2, 2), "image/png", other);
    expect(denied.status).toBe(404);
    expect(((await denied.json()) as { message: string }).message).toBe("Chat not found");

    const read = await app.request(`/api/v2/attachments/${created.id}`, {
      headers: { Authorization: `Bearer ${other}` },
    });
    expect(read.status).toBe(404);
    const owner = await app.request(`/api/v2/attachments/${created.id}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(owner.status).toBe(200);
    expect(await repo.get(created.id)).not.toBeNull();
  });
});

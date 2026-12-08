import { describe, expect, it } from "vitest";
import type { Part, SessionUser } from "@texera-v2/protocol";
import { createMemoryChatRepo } from "./repo";
import { createChatService, ServiceError } from "./service";
import { createEventHub } from "../events/hub";
import type { AccessChecker } from "./access";
import type { AttachmentRepo, StoredAttachment } from "../attachments/repo";
import { tokenFor } from "../collab/fixtures";

const ANA: SessionUser = { uid: 1, name: "Ana", email: "ana@example.com", role: "REGULAR" };
const IMAGE = "44444444-4444-4444-8444-444444444444";
const OTHER_CHAT = "33333333-3333-4333-8333-333333333333";

/** An attachments store with one image (IMAGE), which belongs to `chatId`; null means the image does not exist. */
function imageStore(chatId: string | null): Pick<AttachmentRepo, "get"> {
  return {
    async get(id) {
      if (id !== IMAGE || chatId === null) return null;
      const row: StoredAttachment = {
        id: IMAGE,
        chatId,
        mediaType: "image/png",
        size: 1,
        name: null,
        width: null,
        height: null,
        createdByUid: 1,
        createdAt: new Date(),
        bytes: new Uint8Array([1]),
      };
      return row;
    },
  };
}

/** A chat service over a fresh chat. `imageIn` decides where the test image lives: this chat, another, or nowhere. */
async function setup(imageIn: "this" | "other" | "missing") {
  const repo = createMemoryChatRepo();
  const access: AccessChecker = {
    async check() {
      return { readonly: false };
    },
  };
  const chat = await repo.createChat(42, "general", 1);
  const attachments = imageStore(imageIn === "this" ? chat.id : imageIn === "other" ? OTHER_CHAT : null);
  const service = createChatService({ repo, access, hub: createEventHub(), attachments });
  const token = await tokenFor(1, "ana");
  const image: Part = { type: "image", attachmentId: IMAGE };
  const post = (parts: Part[]) =>
    service.post(ANA, token, chat.id, {
      clientMessageId: crypto.randomUUID(),
      parts,
      threadRootId: null,
      anchor: null,
      alsoToChannel: false,
      context: null,
    });
  return { service, chat, token, image, post };
}

describe("chat: image parts must belong to the chat", () => {
  it("an image of the same chat is accepted on post", async () => {
    const { post, image } = await setup("this");
    const { message } = await post([{ type: "text", text: "look" }, image]);
    expect(message.parts).toHaveLength(2);
  });

  it("an image of another chat is refused with 400 'image not found in this chat'", async () => {
    const { post, image } = await setup("other");
    const err = (await post([image]).catch(e => e)) as ServiceError;
    expect(err).toBeInstanceOf(ServiceError);
    expect(err.status).toBe(400);
    expect(err.message).toBe("image not found in this chat");
  });

  it("a missing image is refused the same way", async () => {
    const { post, image } = await setup("missing");
    await expect(post([image])).rejects.toMatchObject({ status: 400, message: "image not found in this chat" });
  });

  it("edit checks image parts against the message's chat too", async () => {
    const { service, post, token, image } = await setup("this");
    const { message } = await post([{ type: "text", text: "first" }]);
    await expect(service.edit(ANA, token, message.id, [image])).resolves.toBeDefined();
    const other = await setup("other");
    const posted = await other.post([{ type: "text", text: "first" }]);
    await expect(other.service.edit(ANA, other.token, posted.message.id, [other.image])).rejects.toMatchObject({
      status: 400,
    });
  });
});

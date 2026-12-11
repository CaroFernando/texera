import { describe, expect, it } from "vitest";
import { AUTO_TITLE_MAX, chatTopic, workflowTopic, type ServerFrame } from "@texera-v2/protocol";
import type { HubClient } from "../events/hub";
import { cleanAutoTitle } from "./service";
import { createTestChat, makeUser, type TestUser } from "./testkit";

function collector() {
  const frames: ServerFrame[] = [];
  const client: HubClient = { send: f => void frames.push(f) };
  return { client, frames };
}

async function setup() {
  const t = createTestChat({ users: [{ uid: 1, name: "alice", email: "alice@example.com" }] });
  const alice: TestUser = await makeUser(1, "alice");
  return { ...t, alice };
}

describe("cleanAutoTitle", () => {
  it("trims, collapses whitespace, and strips quotes and trailing punctuation", () => {
    expect(cleanAutoTitle('  "Filter   setup."  ')).toBe("Filter setup");
    expect(cleanAutoTitle("“Join keys?”")).toBe("Join keys");
    expect(cleanAutoTitle("'Two\nlines'")).toBe("Two lines");
    expect(cleanAutoTitle("Plan: group by!!")).toBe("Plan: group by");
  });

  it("returns empty when nothing usable is left", () => {
    expect(cleanAutoTitle("")).toBe("");
    expect(cleanAutoTitle('  "..."  ')).toBe("");
    expect(cleanAutoTitle('""')).toBe("");
  });

  it("caps the title at AUTO_TITLE_MAX characters, ending with an ellipsis", () => {
    const long = "word ".repeat(40);
    const out = cleanAutoTitle(long);
    expect(Array.from(out)).toHaveLength(AUTO_TITLE_MAX);
    expect(out.endsWith("…")).toBe(true);
    expect(cleanAutoTitle("short title")).toBe("short title");
  });
});

describe("applyAutoTitle", () => {
  it("names a private chat once, cleaned, and publishes chat.updated on chat:<id> only", async () => {
    const s = await setup();
    const chat = await s.service.openPrivateChat(s.alice.user, s.alice.token, 7);
    const onChat = collector();
    const onWorkflow = collector();
    s.hub.subscribe(chatTopic(chat.id), onChat.client);
    s.hub.subscribe(workflowTopic(7), onWorkflow.client);

    expect(await s.service.agent.applyAutoTitle(chat.id, '  "Join key help."  ')).toBe(true);
    expect(await s.service.agent.chatInfo(chat.id)).toEqual({
      visibility: "private",
      autoTitle: false,
      title: "Join key help",
    });
    expect(onChat.frames).toEqual([
      expect.objectContaining({
        type: "chat.updated",
        topic: chatTopic(chat.id),
        chat: expect.objectContaining({ title: "Join key help", autoTitle: false }),
      }),
    ]);
    expect(onWorkflow.frames).toEqual([]);

    // Applied only while autoTitle is still true.
    expect(await s.service.agent.applyAutoTitle(chat.id, "Another name")).toBe(false);
    expect((await s.service.agent.chatInfo(chat.id))?.title).toBe("Join key help");
    expect(onChat.frames).toHaveLength(1);
  });

  it("does nothing when the owner renamed the chat first", async () => {
    const s = await setup();
    const chat = await s.service.openPrivateChat(s.alice.user, s.alice.token, 7);
    await s.service.updateChat(s.alice.user, s.alice.token, chat.id, { title: "Mine" });
    expect(await s.service.agent.applyAutoTitle(chat.id, "Model title")).toBe(false);
    expect(await s.service.agent.chatInfo(chat.id)).toMatchObject({ title: "Mine", autoTitle: false });
  });

  it("does nothing for an empty suggestion, and keeps the placeholder", async () => {
    const s = await setup();
    const chat = await s.service.openPrivateChat(s.alice.user, s.alice.token, 7);
    expect(await s.service.agent.applyAutoTitle(chat.id, '  "..."  ')).toBe(false);
    expect(await s.service.agent.chatInfo(chat.id)).toMatchObject({ title: "New chat", autoTitle: true });
  });

  it("does nothing for a group chat, which never has autoTitle", async () => {
    const s = await setup();
    const general = await s.service.createChat(s.alice.user, s.alice.token, 7, "general");
    expect(await s.service.agent.applyAutoTitle(general.id, "Some title")).toBe(false);
    expect(await s.service.agent.chatInfo(general.id)).toMatchObject({ visibility: "group", title: "general" });
  });

  it("returns null from chatInfo for an unknown chat", async () => {
    const s = await setup();
    expect(await s.service.agent.chatInfo("00000000-0000-4000-8000-000000000000")).toBeNull();
  });
});

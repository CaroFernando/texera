import { describe, expect, it } from "vitest";
import type { Part } from "@texera-v2/protocol";
import { ChatConflict, createMemoryChatRepo, summarizeReplies, groupReactions, type NewMessage } from "./repo";

const T0 = Date.parse("2026-12-01T00:00:00Z");
/** Each call returns a later instant, so messages built in sequence are ordered by creation. */
let tick = 0;
const next = () => new Date(T0 + 1000 * ++tick);

/** Repo with a clock that advances one second per call, so message order is unambiguous. */
function repo() {
  let t = T0;
  return createMemoryChatRepo(() => new Date((t += 1000)));
}

const text = (s: string): Part[] => [{ type: "text", text: s }];

function msg(chatId: string, overrides: Partial<NewMessage> = {}): NewMessage {
  return {
    chatId,
    clientMessageId: null,
    authorKind: "user",
    authorUid: 1,
    authorName: "alice",
    authorHandle: null,
    parts: text("hi"),
    threadRootId: null,
    anchorOperatorId: null,
    anchorLabel: null,
    alsoToChannel: false,
    context: null,
    createdAt: next(),
    ...overrides,
  };
}

describe("chats", () => {
  it("lists chats of one workflow only, oldest first", async () => {
    const r = repo();
    const a = await r.createChat(7, "general", 1);
    await r.createChat(8, "other", 1);
    const b = await r.createChat(7, "random", 1);
    expect((await r.listChats(7)).map(c => c.id)).toEqual([a.id, b.id]);
    expect(await r.listChats(9)).toEqual([]);
  });

  it("rejects a duplicate title in the same workflow, case-insensitively", async () => {
    const r = repo();
    await r.createChat(7, "General", 1);
    await expect(r.createChat(7, "general", 2)).rejects.toBeInstanceOf(ChatConflict);
  });

  it("allows the same title in another workflow", async () => {
    const r = repo();
    await r.createChat(7, "general", 1);
    await expect(r.createChat(8, "general", 1)).resolves.toMatchObject({ wid: 8, title: "general" });
  });

  it("renames, archives and un-archives a chat, refusing a title taken by another chat", async () => {
    const r = repo();
    const a = await r.createChat(7, "general", 1);
    const b = await r.createChat(7, "random", 1);
    await expect(r.updateChat(b.id, { title: "GENERAL" })).rejects.toBeInstanceOf(ChatConflict);
    expect((await r.updateChat(b.id, { title: "random" })).title).toBe("random");
    const archived = await r.updateChat(a.id, { archivedAt: new Date(T0) });
    expect(archived.archivedAt).toEqual(new Date(T0));
    expect((await r.updateChat(a.id, { archivedAt: null })).archivedAt).toBeNull();
  });

  it("returns null for an unknown chat", async () => {
    expect(await repo().getChat("00000000-0000-4000-8000-000000000000")).toBeNull();
  });
});

describe("messages", () => {
  it("is idempotent on (chatId, clientMessageId)", async () => {
    const r = repo();
    const chat = await r.createChat(7, "general", 1);
    const first = await r.insertMessage(msg(chat.id, { clientMessageId: "c-1", parts: text("one") }));
    const again = await r.insertMessage(msg(chat.id, { clientMessageId: "c-1", parts: text("two") }));
    expect(first.created).toBe(true);
    expect(again.created).toBe(false);
    expect(again.message.id).toBe(first.message.id);
    expect(again.message.parts).toEqual(text("one"));
  });

  it("does not dedupe messages without a clientMessageId, nor the same id in another chat", async () => {
    const r = repo();
    const a = await r.createChat(7, "a", 1);
    const b = await r.createChat(7, "b", 1);
    const x = await r.insertMessage(msg(a.id));
    const y = await r.insertMessage(msg(a.id));
    const z = await r.insertMessage(msg(b.id, { clientMessageId: "same" }));
    const w = await r.insertMessage(msg(a.id, { clientMessageId: "same" }));
    expect(x.message.id).not.toBe(y.message.id);
    expect(z.created && w.created).toBe(true);
  });

  it("lists the channel with roots and alsoToChannel replies only, oldest first", async () => {
    const r = repo();
    const chat = await r.createChat(7, "general", 1);
    const root = (await r.insertMessage(msg(chat.id, { parts: text("root") }))).message;
    const hidden = await r.insertMessage(msg(chat.id, { threadRootId: root.id, parts: text("thread only") }));
    const shown = await r.insertMessage(
      msg(chat.id, { threadRootId: root.id, alsoToChannel: true, parts: text("also") }),
    );
    const last = await r.insertMessage(msg(chat.id, { parts: text("last") }));
    const ids = (await r.listChannel(chat.id, undefined, 50)).map(m => m.id);
    expect(ids).toEqual([root.id, shown.message.id, last.message.id]);
    expect(ids).not.toContain(hidden.message.id);
  });

  it("pages the channel: limit keeps the newest, `before` is exclusive, order stays oldest first", async () => {
    const r = repo();
    const chat = await r.createChat(7, "general", 1);
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) ids.push((await r.insertMessage(msg(chat.id, { parts: text(`m${i}`) }))).message.id);
    const newest = await r.listChannel(chat.id, undefined, 2);
    expect(newest.map(m => m.id)).toEqual([ids[3], ids[4]]);
    const older = await r.getMessage(ids[3]);
    const page = await r.listChannel(chat.id, { createdAt: older!.createdAt, id: older!.id }, 2);
    expect(page.map(m => m.id)).toEqual([ids[1], ids[2]]);
  });

  it("pages across a boundary where several messages share one createdAt, without gaps or repeats", async () => {
    const r = repo();
    const chat = await r.createChat(7, "general", 1);
    const same = new Date(T0 + 500_000);
    const sent: string[] = [];
    for (let i = 0; i < 5; i++) {
      sent.push((await r.insertMessage(msg(chat.id, { createdAt: same, parts: text(`s${i}`) }))).message.id);
    }
    const all = (await r.listChannel(chat.id, undefined, 100)).map(m => m.id);
    expect([...all].sort()).toEqual([...sent].sort());
    expect(all).toEqual([...all].sort()); // equal times are ordered by id

    const seen: string[] = [];
    let cursor: string | undefined;
    for (let guard = 0; guard < 10; guard++) {
      const anchor = cursor ? await r.getMessage(cursor) : null;
      const page = await r.listChannel(chat.id, anchor ? { createdAt: anchor.createdAt, id: anchor.id } : undefined, 2);
      if (page.length === 0) break;
      seen.unshift(...page.map(m => m.id));
      cursor = page[0].id;
    }
    expect(seen).toEqual(all);
  });

  it("lists a thread's replies oldest first and reply stats with at most three distinct authors", async () => {
    const r = repo();
    const chat = await r.createChat(7, "general", 1);
    const root = (await r.insertMessage(msg(chat.id))).message;
    for (const uid of [1, 2, 2, 3, 4]) {
      await r.insertMessage(msg(chat.id, { threadRootId: root.id, authorUid: uid, authorName: `u${uid}` }));
    }
    expect((await r.listThread(root.id)).map(m => m.authorUid)).toEqual([1, 2, 2, 3, 4]);
    const stats = (await r.replyStats([root.id])).get(root.id)!;
    expect(stats.count).toBe(5);
    expect(stats.authors).toEqual([
      { uid: 4, name: "u4" },
      { uid: 3, name: "u3" },
      { uid: 2, name: "u2" },
    ]);
    expect(stats.lastReplyAt).not.toBeNull();
  });

  it("omits roots without replies and does not count deleted replies", async () => {
    const r = repo();
    const chat = await r.createChat(7, "general", 1);
    const root = (await r.insertMessage(msg(chat.id))).message;
    const reply = await r.insertMessage(msg(chat.id, { threadRootId: root.id }));
    await r.softDelete(reply.message.id, new Date(T0));
    expect((await r.replyStats([root.id])).has(root.id)).toBe(false);
  });

  it("lists anchored roots only", async () => {
    const r = repo();
    const chat = await r.createChat(7, "general", 1);
    await r.insertMessage(msg(chat.id));
    const anchored = await r.insertMessage(msg(chat.id, { anchorOperatorId: "op-1", anchorLabel: "Scan" }));
    await r.insertMessage(msg(chat.id, { threadRootId: anchored.message.id, anchorOperatorId: null }));
    expect((await r.listAnchoredRoots(chat.id)).map(m => m.id)).toEqual([anchored.message.id]);
  });

  it("edits parts and soft-deletes (parts cleared, deletedAt set)", async () => {
    const r = repo();
    const chat = await r.createChat(7, "general", 1);
    const m = (await r.insertMessage(msg(chat.id, { parts: text("a") }))).message;
    const edited = await r.editMessage(m.id, text("b"), new Date(T0 + 5000));
    expect(edited.parts).toEqual(text("b"));
    expect(edited.editedAt).toEqual(new Date(T0 + 5000));
    const deleted = await r.softDelete(m.id, new Date(T0 + 9000));
    expect(deleted.parts).toEqual([]);
    expect(deleted.deletedAt).toEqual(new Date(T0 + 9000));
  });

  it("returns null for an unknown message", async () => {
    expect(await repo().getMessage("00000000-0000-4000-8000-000000000000")).toBeNull();
  });
});

describe("reactions", () => {
  it("toggles a user's reaction on and off and groups by emoji", async () => {
    const r = repo();
    const chat = await r.createChat(7, "general", 1);
    const m = (await r.insertMessage(msg(chat.id))).message;
    expect(await r.toggleReaction(m.id, 1, "👍")).toBe(true);
    expect(await r.toggleReaction(m.id, 2, "👍")).toBe(true);
    expect(await r.toggleReaction(m.id, 2, "🎉")).toBe(true);
    expect((await r.reactions([m.id])).get(m.id)).toEqual([
      { emoji: "👍", uids: [1, 2] },
      { emoji: "🎉", uids: [2] },
    ]);
    expect(await r.toggleReaction(m.id, 1, "👍")).toBe(false);
    expect((await r.reactions([m.id])).get(m.id)).toEqual([
      { emoji: "👍", uids: [2] },
      { emoji: "🎉", uids: [2] },
    ]);
  });

  it("groupReactions and summarizeReplies handle empty input", () => {
    expect(groupReactions([])).toEqual(new Map());
    expect(summarizeReplies([])).toEqual({ count: 0, lastReplyAt: null, authors: [] });
  });
});

describe("unread counts", () => {
  it("counts channel messages by others after the read marker, and all of them without a marker", async () => {
    const r = repo();
    const chat = await r.createChat(7, "general", 1);
    await r.insertMessage(msg(chat.id, { authorUid: 2 }));
    await r.insertMessage(msg(chat.id, { authorUid: 1 })); // own message: not unread
    await r.insertMessage(msg(chat.id, { authorUid: 3 }));
    expect(await r.unreadCount(chat.id, 1)).toBe(2);

    await r.markRead(chat.id, 1, next());
    expect(await r.unreadCount(chat.id, 1)).toBe(0);

    await r.insertMessage(msg(chat.id, { authorUid: 2 }));
    expect(await r.unreadCount(chat.id, 1)).toBe(1);
  });

  it("ignores thread replies that are not also sent to the channel", async () => {
    const r = repo();
    const chat = await r.createChat(7, "general", 1);
    const root = (await r.insertMessage(msg(chat.id, { authorUid: 1 }))).message;
    await r.insertMessage(msg(chat.id, { authorUid: 2, threadRootId: root.id }));
    expect(await r.unreadCount(chat.id, 1)).toBe(0);
    await r.insertMessage(msg(chat.id, { authorUid: 2, threadRootId: root.id, alsoToChannel: true }));
    expect(await r.unreadCount(chat.id, 1)).toBe(1);
  });

  it("never moves the read marker backwards", async () => {
    const r = repo();
    const chat = await r.createChat(7, "general", 1);
    await r.insertMessage(msg(chat.id, { authorUid: 2 }));
    await r.markRead(chat.id, 1, next());
    await r.markRead(chat.id, 1, new Date(T0));
    await r.insertMessage(msg(chat.id, { authorUid: 2, createdAt: new Date(T0 + 1000) }));
    expect(await r.unreadCount(chat.id, 1)).toBe(0);
  });

  it("reports the last channel message time, or null for an empty chat", async () => {
    const r = repo();
    const chat = await r.createChat(7, "general", 1);
    expect(await r.lastMessageAt(chat.id)).toBeNull();
    const m = await r.insertMessage(msg(chat.id));
    expect(await r.lastMessageAt(chat.id)).toEqual(m.message.createdAt);
  });
});

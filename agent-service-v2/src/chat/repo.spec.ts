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
    expect((await r.listChats(7, 1)).map(c => c.id)).toEqual([a.id, b.id]);
    expect(await r.listChats(9, 1)).toEqual([]);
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

  it("creates group chats with visibility group and no owner", async () => {
    const r = repo();
    const a = await r.createChat(7, "general", 1);
    expect(a).toMatchObject({ visibility: "group", ownerUid: null });
  });
});

describe("private chats", () => {
  it("creates a private chat titled New chat with autoTitle set, one per call", async () => {
    const r = repo();
    const first = await r.createPrivateChat(7, 1);
    expect(first).toMatchObject({ wid: 7, title: "New chat", visibility: "private", ownerUid: 1, autoTitle: true });
    const second = await r.createPrivateChat(7, 1);
    expect(second.id).not.toBe(first.id);
    expect((await r.listChats(7, 1)).filter(c => c.visibility === "private")).toHaveLength(2);
  });

  it("returns the latest private chat by last message time, then by creation, skipping archived ones", async () => {
    const r = repo();
    const a = await r.createPrivateChat(7, 1);
    const b = await r.createPrivateChat(7, 1);
    // No messages yet: the newer creation wins.
    expect((await r.latestPrivateChat(7, 1))?.id).toBe(b.id);
    // A message in the older chat makes it the most recently active one.
    await r.insertMessage(msg(a.id, { authorKind: "user", authorUid: 1 }));
    expect((await r.latestPrivateChat(7, 1))?.id).toBe(a.id);
    // Archived chats are skipped.
    await r.updateChat(a.id, { archivedAt: new Date() });
    expect((await r.latestPrivateChat(7, 1))?.id).toBe(b.id);
    await r.updateChat(b.id, { archivedAt: new Date() });
    expect(await r.latestPrivateChat(7, 1)).toBeNull();
  });

  it("openOrCreatePrivateChat creates one chat for concurrent first opens, and reuses the latest one after", async () => {
    const r = repo();
    const opened = await Promise.all([1, 2, 3, 4].map(() => r.openOrCreatePrivateChat(7, 1)));
    expect(new Set(opened.map(c => c.id)).size).toBe(1);
    expect((await r.listChats(7, 1)).filter(c => c.visibility === "private")).toHaveLength(1);
    // A newer chat with activity becomes the one the default open returns.
    const newer = await r.createPrivateChat(7, 1);
    await r.insertMessage(msg(newer.id, { authorKind: "user", authorUid: 1 }));
    expect((await r.openOrCreatePrivateChat(7, 1)).id).toBe(newer.id);
  });

  it("never returns another user's or another workflow's private chat", async () => {
    const r = repo();
    await r.createPrivateChat(7, 2);
    await r.createPrivateChat(8, 1);
    expect(await r.latestPrivateChat(7, 1)).toBeNull();
    expect(await r.latestPrivateChat(7, 3)).toBeNull();
  });

  it("lists group chats and all of the caller's private chats (archived included), and none of others'", async () => {
    const r = repo();
    const general = await r.createChat(7, "general", 1);
    const mine = await r.createPrivateChat(7, 1);
    const archived = await r.createPrivateChat(7, 1);
    await r.updateChat(archived.id, { archivedAt: new Date() });
    const theirs = await r.createPrivateChat(7, 2);
    const otherWorkflow = await r.createPrivateChat(8, 1);
    const forAlice = (await r.listChats(7, 1)).map(c => c.id);
    expect(forAlice).toEqual([general.id, mine.id, archived.id]);
    expect(forAlice).not.toContain(theirs.id);
    expect(forAlice).not.toContain(otherWorkflow.id);
    expect((await r.listChats(7, 3)).map(c => c.id)).toEqual([general.id]);
  });

  it("does not count a private chat as a group chat for the title rules", async () => {
    const r = repo();
    await r.createPrivateChat(7, 1);
    // The private chat's title is not reserved: a group chat may take it, and then only group titles clash.
    await expect(r.createChat(7, "new chat", 1)).resolves.toMatchObject({ visibility: "group" });
    await expect(r.createChat(7, "NEW CHAT", 2)).rejects.toBeInstanceOf(ChatConflict);
  });

  it("does not let a group rename clash with a private chat title, and does not check private renames", async () => {
    const r = repo();
    const group = await r.createChat(7, "general", 1);
    const mine = await r.createPrivateChat(7, 1);
    await r.createChat(7, "taken", 1);
    await expect(r.updateChat(group.id, { title: "New chat" })).resolves.toMatchObject({ title: "New chat" });
    await expect(r.updateChat(mine.id, { title: "taken" })).resolves.toMatchObject({ title: "taken" });
  });

  it("keeps a private chat's owner and autoTitle through reads", async () => {
    const r = repo();
    const mine = await r.createPrivateChat(7, 1);
    expect(await r.getChat(mine.id)).toMatchObject({
      visibility: "private",
      ownerUid: 1,
      title: "New chat",
      autoTitle: true,
    });
  });

  it("sets the title with setAutoTitleIfPending only while autoTitle is still true", async () => {
    const r = repo();
    const mine = await r.createPrivateChat(7, 1);
    expect(await r.setAutoTitleIfPending(mine.id, "Filter setup")).toMatchObject({
      title: "Filter setup",
      autoTitle: false,
    });
    // Already named: a second conditional write does nothing.
    expect(await r.setAutoTitleIfPending(mine.id, "Other")).toBeNull();
    expect((await r.getChat(mine.id))?.title).toBe("Filter setup");

    // An owner's rename clears autoTitle, so the model's title is not applied afterwards.
    const renamed = await r.createPrivateChat(7, 1);
    await r.updateChat(renamed.id, { title: "My pick", autoTitle: false });
    expect(await r.setAutoTitleIfPending(renamed.id, "Model title")).toBeNull();
    expect((await r.getChat(renamed.id))?.title).toBe("My pick");
    expect(await r.setAutoTitleIfPending("missing-chat", "x")).toBeNull();
  });
});

describe("messages", () => {
  it("stores a shared-from-private-chat stamp on system messages and returns null otherwise", async () => {
    const r = repo();
    const chat = await r.createChat(7, "general", 1);
    const shared = {
      byUid: 2,
      byName: "ben",
      agentName: "Texera",
    };
    const stamped = await r.insertMessage(msg(chat.id, { authorKind: "system", authorUid: null, shared }));
    expect(stamped.message.shared).toEqual(shared);
    const plain = await r.insertMessage(msg(chat.id));
    expect(plain.message.shared).toBeNull();
    expect((await r.getMessage(stamped.message.id))?.shared).toEqual(shared);
  });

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

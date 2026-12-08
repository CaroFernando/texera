import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import { requireUser, type AuthVariables } from "../auth/middleware";
import { createTestChat, makeUser, TEST_SECRET, type TestUser } from "../chat/testkit";
import { createMemoryFollowUpRepo } from "./repo";
import { createFollowUpService } from "./service";
import { followUpRoutes } from "./routes";
import { scheduleInput } from "./testkit";

const UNKNOWN = "99999999-9999-4999-8999-999999999999";

async function setup() {
  const t = createTestChat({
    workflows: { 7: { owner: "alice" }, 8: { owner: "carol" } },
    grants: { 1: [7], 2: [7], 3: [8] },
  });
  const alice = await makeUser(1, "alice");
  const ben = await makeUser(2, "ben");
  const carol = await makeUser(3, "carol");
  const group = await t.service.createChat(alice.user, alice.token, 7, "general");
  const priv = await t.service.openPrivateChat(alice.user, alice.token, 7);

  const service = createFollowUpService({
    repo: createMemoryFollowUpRepo(),
    hub: t.hub,
    chat: t.service,
    chatArchived: async () => false,
    system: { postSystem: async () => {} },
    starter: () => undefined,
    tokenValid: async () => true,
    setTimer: () => 0,
    clearTimer: () => {},
    logger: { error() {}, warn() {} },
  });

  const app = new Hono<{ Variables: AuthVariables }>();
  followUpRoutes(app, { service, auth: requireUser(TEST_SECRET) });

  const call = (method: string, path: string, user?: TestUser) =>
    app.request(path, { method, headers: user ? { Authorization: `Bearer ${user.token}` } : {} });

  const schedule = (chatId: string) =>
    service.schedule(scheduleInput({ chatId, wid: 7, requestedBy: { uid: 1, name: "alice" }, token: alice.token }));

  return { service, call, alice, ben, carol, group: group.id, priv: priv.id, schedule };
}

describe("follow-up routes", () => {
  it("require a Texera login token", async () => {
    const { call, group } = await setup();
    expect((await call("GET", `/api/v2/chats/${group}/followups`)).status).toBe(401);
  });

  it("GET lists the chat's follow-ups with 200", async () => {
    const { call, alice, group, schedule } = await setup();
    const f = await schedule(group);
    const res = await call("GET", `/api/v2/chats/${group}/followups`, alice);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([f]);
  });

  it("GET answers 404 for a malformed id and for someone else's private chat", async () => {
    const { call, alice, ben, priv, schedule } = await setup();
    await schedule(priv);
    expect((await call("GET", "/api/v2/chats/not-a-uuid/followups", alice)).status).toBe(404);
    expect((await call("GET", `/api/v2/chats/${priv}/followups`, ben)).status).toBe(404);
  });

  it("GET answers 403 without workflow access", async () => {
    const { call, carol, group } = await setup();
    expect((await call("GET", `/api/v2/chats/${group}/followups`, carol)).status).toBe(403);
  });

  it("DELETE cancels with 200, then answers 409 for the finished one", async () => {
    const { call, alice, group, schedule } = await setup();
    const f = await schedule(group);
    const res = await call("DELETE", `/api/v2/followups/${f.id}`, alice);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: f.id, status: "cancelled", detail: "Cancelled by alice" });
    expect((await call("DELETE", `/api/v2/followups/${f.id}`, alice)).status).toBe(409);
  });

  it("DELETE answers 404 for an unknown or malformed id", async () => {
    const { call, alice } = await setup();
    expect((await call("DELETE", `/api/v2/followups/${UNKNOWN}`, alice)).status).toBe(404);
    expect((await call("DELETE", "/api/v2/followups/nope", alice)).status).toBe(404);
  });

  it("DELETE answers 404 for someone else's private chat and 403 without workflow access", async () => {
    const { call, alice, ben, carol, priv, group, schedule } = await setup();
    const hidden = await schedule(priv);
    const visible = await schedule(group);
    expect((await call("DELETE", `/api/v2/followups/${hidden.id}`, ben)).status).toBe(404);
    expect((await call("DELETE", `/api/v2/followups/${visible.id}`, carol)).status).toBe(403);
    expect((await call("DELETE", `/api/v2/followups/${hidden.id}`, alice)).status).toBe(200);
  });
});

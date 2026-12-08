import { describe, expect, it } from "vitest";
import { tokenFor, TEST_SECRET } from "../collab/fixtures";
import { proposalRoutes } from "./routes";
import { ANA, annotateOp, draftOf, harness, setProps, WID } from "./testkit";

const UNKNOWN = "99999999-9999-4999-8999-999999999999";

/** Response bodies are JSON objects in every route under test. */
const json = async (res: Response): Promise<Record<string, any>> => (await res.json()) as Record<string, any>;

async function setup() {
  const h = harness();
  const app = proposalRoutes({ jwtSecret: TEST_SECRET, service: h.service });
  const anaToken = await tokenFor(ANA.uid, ANA.name.toLowerCase());
  const benToken = await tokenFor(2, "ben");
  h.texera.state.readonlyTokens.add(benToken);
  const call = (method: string, path: string, opts: { token?: string; body?: unknown; raw?: string } = {}) =>
    app.request(path, {
      method,
      headers: {
        ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
        ...(opts.body !== undefined || opts.raw !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: opts.raw ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
    });
  return { h, app, anaToken, benToken, call };
}

describe("proposal routes", () => {
  it("requires a Texera login token", async () => {
    const { call } = await setup();
    const res = await call("GET", `/api/v2/workflows/${WID}/state`);
    expect(res.status).toBe(401);
  });

  it("GET state answers with the workflow's proposals, locks, annotations, settings and canWrite", async () => {
    const { call, anaToken, benToken } = await setup();
    const ana = await call("GET", `/api/v2/workflows/${WID}/state`, { token: anaToken });
    expect(ana.status).toBe(200);
    expect(await json(ana)).toEqual(
      expect.objectContaining({ proposals: [], locks: [], annotations: [], canWrite: true }),
    );
    const ben = await call("GET", `/api/v2/workflows/${WID}/state`, { token: benToken });
    expect((await json(ben)).canWrite).toBe(false);
  });

  it("rejects a non-integer wid with 400 and an unknown or malformed proposal id with 404", async () => {
    const { call, anaToken } = await setup();
    const badWid = await call("GET", `/api/v2/workflows/abc/state`, { token: anaToken });
    expect(badWid.status).toBe(400);
    expect((await json(badWid)).message).toContain("wid");
    const malformed = await call("POST", `/api/v2/proposals/not-a-uuid/accept`, { token: anaToken });
    expect(malformed.status).toBe(404);
    const unknown = await call("POST", `/api/v2/proposals/${UNKNOWN}/accept`, { token: anaToken });
    expect(unknown.status).toBe(404);
    expect(await json(unknown)).toEqual({ message: "Proposal not found" });
  });

  it("accept returns 200 with the proposal and warnings, then 409 once it is decided", async () => {
    const { h, call, anaToken } = await setup();
    const p = await h.service.createFromDraft(draftOf(h, [setProps("a", { x: 1 })]));
    const first = await call("POST", `/api/v2/proposals/${p.id}/accept`, { token: anaToken });
    expect(first.status).toBe(200);
    expect(await json(first)).toEqual({ proposal: expect.objectContaining({ status: "accepted" }), warnings: [] });

    const again = await call("POST", `/api/v2/proposals/${p.id}/accept`, { token: anaToken });
    expect(again.status).toBe(409);
    expect((await json(again)).message).toContain("accepted");
  });

  it("accept of a stale proposal is 409 with the conflicts in the body", async () => {
    const { h, call, anaToken } = await setup();
    const p = await h.service.createFromDraft(draftOf(h, [setProps("a", { x: 1 })]));
    h.texera.state.content.operators[0].operatorProperties = { y: 2 };
    const res = await call("POST", `/api/v2/proposals/${p.id}/accept`, { token: anaToken });
    expect(res.status).toBe(409);
    const body = await json(res);
    expect(body.message).toContain("changed");
    expect(body.proposal.status).toBe("stale");
    expect(body.conflicts).toEqual([expect.objectContaining({ entityId: "a" })]);
  });

  it("read-only users get 403 when accepting, rejecting or changing settings", async () => {
    const { h, call, benToken } = await setup();
    const p = await h.service.createFromDraft(draftOf(h, [setProps("a", { x: 1 })]));
    expect((await call("POST", `/api/v2/proposals/${p.id}/accept`, { token: benToken })).status).toBe(403);
    expect((await call("POST", `/api/v2/proposals/${p.id}/reject`, { token: benToken })).status).toBe(403);
    const put = await call("PUT", `/api/v2/workflows/${WID}/agent-settings`, {
      token: benToken,
      body: { edit: "auto" },
    });
    expect(put.status).toBe(403);
  });

  it("reject returns the rejected proposal", async () => {
    const { h, call, anaToken } = await setup();
    const p = await h.service.createFromDraft(draftOf(h, [setProps("a", { x: 1 })]));
    const res = await call("POST", `/api/v2/proposals/${p.id}/reject`, { token: anaToken });
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ proposal: expect.objectContaining({ status: "rejected" }) });
  });

  it("revert of a pending proposal is 409", async () => {
    const { h, call, anaToken } = await setup();
    const p = await h.service.createFromDraft(draftOf(h, [setProps("a", { x: 1 })]));
    const res = await call("POST", `/api/v2/proposals/${p.id}/revert`, { token: anaToken });
    expect(res.status).toBe(409);
  });

  it("PUT agent-settings validates the body (400) and saves a valid partial update (200)", async () => {
    const { call, anaToken } = await setup();
    const path = `/api/v2/workflows/${WID}/agent-settings`;
    const bad = await call("PUT", path, { token: anaToken, body: { edit: "sideways" } });
    expect(bad.status).toBe(400);
    expect((await json(bad)).message).toContain("edit");
    const notJson = await call("PUT", path, { token: anaToken, raw: "{nope" });
    expect(notJson.status).toBe(400);
    const ok = await call("PUT", path, { token: anaToken, body: { edit: "auto", runMaxPerTurn: 3 } });
    expect(ok.status).toBe(200);
    expect(await json(ok)).toMatchObject({ edit: "auto", runMaxPerTurn: 3 });
  });

  it("break lock is 404 when nothing holds the operator; resolve annotation is 404 when unknown", async () => {
    const { call, anaToken } = await setup();
    const lock = await call("POST", `/api/v2/workflows/${WID}/locks/a/break`, { token: anaToken });
    expect(lock.status).toBe(404);
    const annotation = await call("POST", `/api/v2/annotations/${UNKNOWN}/resolve`, { token: anaToken });
    expect(annotation.status).toBe(404);
  });

  it("resolve annotation returns the resolved annotation", async () => {
    const { h, call, anaToken } = await setup();
    await h.service.createFromDraft(draftOf(h, [annotateOp("a", "hint")]));
    const [note] = (await h.service.state(ANA, anaToken, WID)).annotations;
    const res = await call("POST", `/api/v2/annotations/${note.id}/resolve`, { token: anaToken });
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ annotation: expect.objectContaining({ status: "resolved" }) });
  });
});

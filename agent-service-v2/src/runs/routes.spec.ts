import { describe, expect, it } from "vitest";
import { tokenFor, TEST_SECRET } from "../collab/fixtures";
import { runRoutes } from "./routes";
import { requestOf, runHarness, WID } from "./testkit";

const UNKNOWN = "99999999-9999-4999-8999-999999999999";

async function setup() {
  const h = runHarness();
  const app = runRoutes({ jwtSecret: TEST_SECRET, service: h.service });
  const token = await tokenFor(1, "ana");
  const bad = await tokenFor(2, "ben");
  h.texera.state.readonlyTokens.add(bad);
  const call = (method: string, path: string, token?: string) =>
    app.request(path, { method, headers: token ? { Authorization: `Bearer ${token}` } : {} });
  return { h, call, token, bad };
}

describe("run routes", () => {
  it("require a Texera login token", async () => {
    const { call } = await setup();
    expect((await call("GET", `/api/v2/workflows/${WID}/runs`)).status).toBe(401);
  });

  it("list the runs of a workflow", async () => {
    const { h, call, token } = await setup();
    await h.service.request(requestOf(h));
    const res = await call("GET", `/api/v2/workflows/${WID}/runs`, token);
    expect(res.status).toBe(200);
    expect(((await res.json()) as unknown[]).length).toBe(1);
  });

  it("answer 400 for a bad wid and 404 for malformed or unknown run ids", async () => {
    const { call, token } = await setup();
    expect((await call("GET", "/api/v2/workflows/abc/runs", token)).status).toBe(400);
    expect((await call("GET", "/api/v2/runs/not-a-uuid", token)).status).toBe(404);
    const unknown = await call("GET", `/api/v2/runs/${UNKNOWN}`, token);
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toEqual({ message: "Run not found" });
  });

  it("result needs operatorId (400) and an operator that has a result (404 otherwise)", async () => {
    const { h, call, token } = await setup();
    h.settings.run = "auto";
    const r = await h.service.request(requestOf(h));
    await h.service.idle();
    if (!r.ok) throw new Error("expected ok");
    expect((await call("GET", `/api/v2/runs/${r.run.id}/result`, token)).status).toBe(400);
    expect((await call("GET", `/api/v2/runs/${r.run.id}/result?operatorId=a`, token)).status).toBe(200);
    expect((await call("GET", `/api/v2/runs/${r.run.id}/result?operatorId=zz`, token)).status).toBe(404);
  });

  it("approve is 403 for read-only users and 200 for writers; a second approve is 409", async () => {
    const { h, call, token, bad } = await setup();
    const r = await h.service.request(requestOf(h));
    if (!r.ok) throw new Error("expected ok");
    expect((await call("POST", `/api/v2/runs/${r.run.id}/approve`, bad)).status).toBe(403);
    expect((await call("POST", `/api/v2/runs/${r.run.id}/approve`, token)).status).toBe(200);
    await h.service.idle();
    const again = await call("POST", `/api/v2/runs/${r.run.id}/approve`, token);
    expect(again.status).toBe(409);
    expect(((await again.json()) as { message: string }).message).toContain("completed");
  });

  it("deny answers 200 for a pending run; cancel of an unknown run is 404", async () => {
    const { h, call, token } = await setup();
    const r = await h.service.request(requestOf(h));
    if (!r.ok) throw new Error("expected ok");
    const denied = await call("POST", `/api/v2/runs/${r.run.id}/deny`, token);
    expect(await denied.json()).toMatchObject({ status: "denied" });
    expect((await call("POST", `/api/v2/runs/${UNKNOWN}/cancel`, token)).status).toBe(404);
  });
});

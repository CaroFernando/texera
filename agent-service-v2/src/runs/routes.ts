import { Hono, type Context } from "hono";
import { type SessionUser } from "@texera-v2/protocol";
import { extractBearerToken } from "../auth/jwt";
import { requireUser, type AuthVariables } from "../auth/middleware";
import { logger } from "../logger";
import { RunError, type RunService } from "./service";

export interface RunRouteDeps {
  jwtSecret: string;
  service: RunService;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const tokenOf = (c: Context) => extractBearerToken(c.req.header("Authorization")) ?? "";
const user = (c: Context) => c.get("user") as SessionUser;

function uuidParam(c: Context, name: string): string {
  const raw = c.req.param(name) ?? "";
  if (!UUID.test(raw)) throw new RunError(404, "Not found");
  return raw;
}

function parseWid(raw: string | undefined): number {
  if (raw === undefined || !/^[1-9]\d*$/.test(raw)) throw new RunError(400, "wid must be a positive integer");
  return Number(raw);
}

/** Agent run HTTP API (M2). Every route needs a Texera login token; Texera decides access to the workflow. */
export function runRoutes(deps: RunRouteDeps) {
  const app = new Hono<{ Variables: AuthVariables }>();
  const auth = requireUser(deps.jwtSecret);
  const { service } = deps;

  app.onError((err, c) => {
    if (err instanceof RunError) return c.json({ message: err.message, ...err.body }, err.status);
    logger.error({ err, method: c.req.method, path: c.req.path }, "run request failed");
    return c.json({ message: "Internal server error" }, 500);
  });

  app.get("/api/v2/workflows/:wid/runs", auth, async c => {
    const wid = parseWid(c.req.param("wid"));
    return c.json(await service.list(user(c), tokenOf(c), wid), 200);
  });

  app.get("/api/v2/runs/:id", auth, async c => {
    const id = uuidParam(c, "id");
    return c.json(await service.get(user(c), tokenOf(c), id), 200);
  });

  app.get("/api/v2/runs/:id/result", auth, async c => {
    const id = uuidParam(c, "id");
    const operatorId = c.req.query("operatorId") ?? "";
    if (!operatorId) throw new RunError(400, "operatorId is required");
    return c.json(await service.result(user(c), tokenOf(c), id, operatorId), 200);
  });

  app.post("/api/v2/runs/:id/approve", auth, async c => {
    const id = uuidParam(c, "id");
    return c.json(await service.approve(user(c), tokenOf(c), id), 200);
  });

  app.post("/api/v2/runs/:id/deny", auth, async c => {
    const id = uuidParam(c, "id");
    return c.json(await service.deny(user(c), tokenOf(c), id), 200);
  });

  app.post("/api/v2/runs/:id/cancel", auth, async c => {
    const id = uuidParam(c, "id");
    return c.json(await service.cancel(user(c), tokenOf(c), id), 200);
  });

  return app;
}

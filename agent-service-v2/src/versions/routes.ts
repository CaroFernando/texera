import { Hono, type Context } from "hono";
import { type SessionUser } from "@texera-v2/protocol";
import { extractBearerToken } from "../auth/jwt";
import { requireUser, type AuthVariables } from "../auth/middleware";
import { logger } from "../logger";
import { RestoreRequestSchema, VersionError, type VersionService } from "./service";

export interface VersionRouteDeps {
  jwtSecret: string;
  service: VersionService;
}

const tokenOf = (c: Context) => extractBearerToken(c.req.header("Authorization")) ?? "";

/** Version HTTP API (M2): restore a workflow to an earlier version. Writers only. */
export function versionRoutes(deps: VersionRouteDeps) {
  const app = new Hono<{ Variables: AuthVariables }>();
  const auth = requireUser(deps.jwtSecret);
  const { service } = deps;

  app.onError((err, c) => {
    if (err instanceof VersionError) return c.json({ message: err.message }, err.status);
    logger.error({ err, method: c.req.method, path: c.req.path }, "version request failed");
    return c.json({ message: "Internal server error" }, 500);
  });

  app.post("/api/v2/workflows/:wid/restore", auth, async c => {
    const wid = Number(c.req.param("wid"));
    if (!/^[1-9]\d*$/.test(c.req.param("wid") ?? "")) return c.json({ message: "wid must be a positive integer" }, 400);
    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return c.json({ message: "Request body must be JSON" }, 400);
    }
    const parsed = RestoreRequestSchema.safeParse(raw);
    if (!parsed.success) return c.json({ message: "vid must be a positive integer" }, 400);
    const user = c.get("user") as SessionUser;
    return c.json(await service.restore(user, tokenOf(c), wid, parsed.data.vid), 200);
  });

  return app;
}

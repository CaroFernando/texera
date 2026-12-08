import { Hono, type Context } from "hono";
import { UpdateAutonomySettingsSchema, type SessionUser } from "@texera-v2/protocol";
import { extractBearerToken } from "../auth/jwt";
import { requireUser, type AuthVariables } from "../auth/middleware";
import { logger } from "../logger";
import { ProposalError, type ProposalService } from "./service";

export interface ProposalRouteDeps {
  jwtSecret: string;
  service: ProposalService;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const tokenOf = (c: Context) => extractBearerToken(c.req.header("Authorization")) ?? "";

function notFound(): never {
  throw new ProposalError(404, "Not found");
}

/** Ids that are not UUIDs cannot exist; they answer 404 without reaching the database. */
function uuidParam(c: Context, name: string): string {
  const raw = c.req.param(name) ?? "";
  if (!UUID.test(raw)) notFound();
  return raw;
}

function parseWid(raw: string | undefined): number {
  if (raw === undefined || !/^[1-9]\d*$/.test(raw)) {
    throw new ProposalError(400, "wid must be a positive integer");
  }
  return Number(raw);
}

/** Proposal, lock and settings HTTP API (M5). Every route needs a Texera login token; Texera decides access. */
export function proposalRoutes(deps: ProposalRouteDeps) {
  const app = new Hono<{ Variables: AuthVariables }>();
  const auth = requireUser(deps.jwtSecret);
  const { service } = deps;

  app.onError((err, c) => {
    if (err instanceof ProposalError) {
      return c.json({ message: err.message, ...err.body }, err.status);
    }
    logger.error({ err, method: c.req.method, path: c.req.path }, "proposal request failed");
    return c.json({ message: "Internal server error" }, 500);
  });

  const user = (c: Context) => c.get("user") as SessionUser;

  app.get("/api/v2/workflows/:wid/state", auth, async c => {
    const wid = parseWid(c.req.param("wid"));
    return c.json(await service.state(user(c), tokenOf(c), wid), 200);
  });

  app.post("/api/v2/proposals/:id/accept", auth, async c => {
    const id = uuidParam(c, "id");
    return c.json(await service.accept(user(c), tokenOf(c), id), 200);
  });

  app.post("/api/v2/proposals/:id/reject", auth, async c => {
    const id = uuidParam(c, "id");
    return c.json({ proposal: await service.reject(user(c), tokenOf(c), id) }, 200);
  });

  app.post("/api/v2/proposals/:id/revert", auth, async c => {
    const id = uuidParam(c, "id");
    return c.json({ proposal: await service.revert(user(c), tokenOf(c), id) }, 200);
  });

  app.post("/api/v2/proposals/:id/keep", auth, async c => {
    const id = uuidParam(c, "id");
    return c.json({ proposal: await service.keep(user(c), tokenOf(c), id) }, 200);
  });

  app.post("/api/v2/workflows/:wid/locks/:operatorId/break", auth, async c => {
    const wid = parseWid(c.req.param("wid"));
    const operatorId = c.req.param("operatorId") ?? "";
    if (!operatorId) notFound();
    await service.breakLock(user(c), tokenOf(c), wid, operatorId);
    return c.json({ operatorId }, 200);
  });

  app.post("/api/v2/annotations/:id/resolve", auth, async c => {
    const id = uuidParam(c, "id");
    return c.json({ annotation: await service.resolveAnnotation(user(c), tokenOf(c), id) }, 200);
  });

  app.put("/api/v2/workflows/:wid/agent-settings", auth, async c => {
    const wid = parseWid(c.req.param("wid"));
    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      throw new ProposalError(400, "Request body must be JSON");
    }
    const parsed = UpdateAutonomySettingsSchema.safeParse(raw);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      throw new ProposalError(
        400,
        first ? `${first.path.join(".") || "body"}: ${first.message}` : "Invalid request body",
      );
    }
    return c.json(await service.updateSettings(user(c), tokenOf(c), wid, parsed.data), 200);
  });

  return app;
}

import type { Context, Hono, MiddlewareHandler } from "hono";
import type { ErrorBody, SessionUser } from "@texera-v2/protocol";
import { extractBearerToken } from "../auth/jwt";
import type { AuthVariables } from "../auth/middleware";
import { AccessError } from "../chat/access";
import { ServiceError } from "../chat/service";
import type { FollowUpService } from "./service";

export interface FollowUpRouteDeps {
  service: FollowUpService;
  /** The Texera login check (requireUser). */
  auth: MiddlewareHandler<{ Variables: AuthVariables }>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const tokenOf = (c: Context) => extractBearerToken(c.req.header("Authorization")) ?? "";
const userOf = (c: Context) => c.get("user") as SessionUser;

const AUTH_STATUS_CODE = {
  401: "unauthorized",
  403: "forbidden",
  404: "not_found",
  502: "upstream_error",
} as const;

/** Maps the errors this module and chat access raise to the chat API's ErrorBody. Other errors are rethrown. */
function errorResponse(c: Context, err: unknown) {
  if (err instanceof ServiceError) {
    return c.json<ErrorBody>({ error: { code: err.code, message: err.message, details: err.details } }, err.status);
  }
  if (err instanceof AccessError) {
    return c.json<ErrorBody>({ error: { code: AUTH_STATUS_CODE[err.status], message: err.message } }, err.status);
  }
  throw err;
}

/**
 * Follow-up HTTP API. Registers the routes on `app`; each handler maps this module's errors itself, so the host's
 * onError does not need to know about them. Other errors reach the host's onError.
 */
export function followUpRoutes(app: Hono<{ Variables: AuthVariables }>, deps: FollowUpRouteDeps): void {
  const { service, auth } = deps;

  const guarded =
    (fn: (c: Context) => Promise<Response>) =>
    async (c: Context): Promise<Response> => {
      try {
        return await fn(c);
      } catch (err) {
        return errorResponse(c, err);
      }
    };

  app.get(
    "/api/v2/chats/:id/followups",
    auth,
    guarded(async c => {
      const id = c.req.param("id") ?? "";
      if (!UUID.test(id)) return c.json<ErrorBody>({ error: { code: "not_found", message: "Not found" } }, 404);
      return c.json(await service.list(userOf(c), tokenOf(c), id), 200);
    }),
  );

  app.delete(
    "/api/v2/followups/:id",
    auth,
    guarded(async c => {
      const id = c.req.param("id") ?? "";
      if (!UUID.test(id)) return c.json<ErrorBody>({ error: { code: "not_found", message: "Not found" } }, 404);
      return c.json(await service.cancel(userOf(c), tokenOf(c), id), 200);
    }),
  );
}

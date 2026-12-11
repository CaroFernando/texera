import { Hono, type Context } from "hono";
import type { ZodType } from "zod";
import {
  CreateChatRequestSchema,
  EditMessageRequestSchema,
  MarkReadRequestSchema,
  OpenPrivateChatRequestSchema,
  PostMessageRequestSchema,
  ShareMessageRequestSchema,
  ToggleReactionRequestSchema,
  UpdateChatRequestSchema,
  type ErrorBody,
  type Member,
  type SessionUser,
} from "@texera-v2/protocol";
import { extractBearerToken } from "../auth/jwt";
import { requireUser, type AuthVariables } from "../auth/middleware";
import { logger } from "../logger";
import { AccessError } from "./access";
import { ServiceError, type ChatService } from "./service";

export interface ChatRouteDeps {
  jwtSecret: string;
  service: ChatService;
  /** Workflow members for @mentions. The caller's access is checked before this runs. */
  listMembers(wid: number, token: string): Promise<Member[]>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEFAULT_MESSAGE_LIMIT = 50;
const MAX_MESSAGE_LIMIT = 100;

const tokenOf = (c: Context) => extractBearerToken(c.req.header("Authorization")) ?? "";

/** Path ids that are not UUIDs cannot exist, so they answer 404 rather than reaching Postgres. */
function uuidParam(c: Context, name: string): string {
  const raw = c.req.param(name) ?? "";
  if (!UUID.test(raw)) throw new ServiceError(404, "not_found", "Not found");
  return raw;
}

function parseWid(raw: string | undefined): number {
  if (raw === undefined || !/^[1-9]\d*$/.test(raw)) {
    throw new ServiceError(400, "bad_request", "wid must be a positive integer");
  }
  return Number(raw);
}

async function readBody<T>(c: Context, schema: ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new ServiceError(400, "bad_request", "Request body must be JSON");
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new ServiceError(
      400,
      "bad_request",
      first ? `${first.path.join(".") || "body"}: ${first.message}` : "Invalid request body",
      parsed.error.issues,
    );
  }
  return parsed.data;
}

const AUTH_STATUS_CODE = {
  401: "unauthorized",
  403: "forbidden",
  404: "not_found",
  502: "upstream_error",
} as const;

/** Chat HTTP API (M3). Every route requires a Texera login token; chat routes also check workflow access. */
export function chatRoutes(deps: ChatRouteDeps) {
  const app = new Hono<{ Variables: AuthVariables }>();
  const auth = requireUser(deps.jwtSecret);
  const { service } = deps;

  app.onError((err, c) => {
    if (err instanceof ServiceError) {
      return c.json<ErrorBody>({ error: { code: err.code, message: err.message, details: err.details } }, err.status);
    }
    if (err instanceof AccessError) {
      return c.json<ErrorBody>({ error: { code: AUTH_STATUS_CODE[err.status], message: err.message } }, err.status);
    }
    logger.error({ err, method: c.req.method, path: c.req.path }, "chat request failed");
    return c.json<ErrorBody>({ error: { code: "internal", message: "Internal server error" } }, 500);
  });

  app.get("/api/v2/chats", auth, async c => {
    const wid = parseWid(c.req.query("wid"));
    return c.json(await service.listChats(c.get("user"), tokenOf(c), wid), 200);
  });

  app.post("/api/v2/chats", auth, async c => {
    const body = await readBody(c, CreateChatRequestSchema);
    return c.json(await service.createChat(c.get("user"), tokenOf(c), body.wid, body.title), 201);
  });

  /**
   * The caller's private chat with the agent on the workflow (spec 11). `new: true` starts another one; by default the
   * most recently active one is returned, or a new one is created when there is none.
   */
  app.post("/api/v2/chats/private", auth, async c => {
    const body = await readBody(c, OpenPrivateChatRequestSchema);
    return c.json(await service.openPrivateChat(c.get("user"), tokenOf(c), body.wid, { new: body.new }), 200);
  });

  app.patch("/api/v2/chats/:id", auth, async c => {
    const id = uuidParam(c, "id");
    const body = await readBody(c, UpdateChatRequestSchema);
    return c.json(await service.updateChat(c.get("user"), tokenOf(c), id, body), 200);
  });

  app.get("/api/v2/chats/:id/messages", auth, async c => {
    const id = uuidParam(c, "id");
    const before = c.req.query("before");
    if (before !== undefined && !UUID.test(before)) {
      throw new ServiceError(400, "bad_request", "before must be a message id");
    }
    const rawLimit = c.req.query("limit");
    const limit = rawLimit === undefined ? DEFAULT_MESSAGE_LIMIT : Number(rawLimit);
    if (!/^\d+$/.test(rawLimit ?? "1") || limit < 1 || limit > MAX_MESSAGE_LIMIT) {
      throw new ServiceError(400, "bad_request", `limit must be an integer from 1 to ${MAX_MESSAGE_LIMIT}`);
    }
    return c.json(await service.listMessages(c.get("user"), tokenOf(c), id, { before, limit }), 200);
  });

  app.get("/api/v2/chats/:id/comments", auth, async c => {
    const id = uuidParam(c, "id");
    return c.json(await service.listComments(c.get("user"), tokenOf(c), id), 200);
  });

  app.post("/api/v2/chats/:id/messages", auth, async c => {
    const id = uuidParam(c, "id");
    const body = await readBody(c, PostMessageRequestSchema);
    const { message, created } = await service.post(c.get("user"), tokenOf(c), id, body);
    return c.json(message, created ? 201 : 200);
  });

  app.post("/api/v2/chats/:id/read", auth, async c => {
    const id = uuidParam(c, "id");
    // The body is optional: an empty one marks the chat read now.
    const text = await c.req.text();
    let at: Date | undefined;
    if (text.trim() !== "") {
      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch {
        throw new ServiceError(400, "bad_request", "Request body must be JSON");
      }
      const parsed = MarkReadRequestSchema.safeParse(raw);
      if (!parsed.success)
        throw new ServiceError(400, "bad_request", "at must be an ISO timestamp", parsed.error.issues);
      at = parsed.data.at ? new Date(parsed.data.at) : undefined;
    }
    await service.markRead(c.get("user"), tokenOf(c), id, at);
    return c.body(null, 204);
  });

  app.get("/api/v2/messages/:id/thread", auth, async c => {
    const id = uuidParam(c, "id");
    return c.json(await service.thread(c.get("user"), tokenOf(c), id), 200);
  });

  app.patch("/api/v2/messages/:id", auth, async c => {
    const id = uuidParam(c, "id");
    const body = await readBody(c, EditMessageRequestSchema);
    return c.json(await service.edit(c.get("user"), tokenOf(c), id, body.parts), 200);
  });

  app.delete("/api/v2/messages/:id", auth, async c => {
    const id = uuidParam(c, "id");
    await service.remove(c.get("user"), tokenOf(c), id);
    return c.body(null, 204);
  });

  /** Shares a finished reply of the caller's private chat into a group chat (spec 11). */
  app.post("/api/v2/messages/:id/share", auth, async c => {
    const id = uuidParam(c, "id");
    const body = await readBody(c, ShareMessageRequestSchema);
    return c.json(await service.share(c.get("user"), tokenOf(c), id, body.targetChatId), 201);
  });

  app.post("/api/v2/messages/:id/reactions", auth, async c => {
    const id = uuidParam(c, "id");
    const body = await readBody(c, ToggleReactionRequestSchema);
    return c.json(await service.toggleReaction(c.get("user"), tokenOf(c), id, body.emoji), 200);
  });

  app.post("/api/v2/turns/:turnId/cancel", auth, async c => {
    const turnId = uuidParam(c, "turnId");
    const status = await service.cancelTurn(c.get("user"), tokenOf(c), turnId);
    return c.json({ turnId, status }, 202);
  });

  app.get("/api/v2/workflows/:wid/members", auth, async c => {
    const wid = parseWid(c.req.param("wid"));
    const user: SessionUser = c.get("user");
    await service.checkWorkflow(user, tokenOf(c), wid);
    return c.json(await deps.listMembers(wid, tokenOf(c)), 200);
  });

  return app;
}

import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { ATTACHMENT_MEDIA_TYPES, MAX_ATTACHMENT_BYTES, type SessionUser } from "@texera-v2/protocol";
import { extractBearerToken } from "../auth/jwt";
import { requireUser, type AuthVariables } from "../auth/middleware";
import { logger } from "../logger";
import { AttachmentError, type AttachmentService } from "./service";

export interface AttachmentRouteDeps {
  jwtSecret: string;
  service: AttachmentService;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const tokenOf = (c: Context) => extractBearerToken(c.req.header("Authorization")) ?? "";
const user = (c: Context) => c.get("user") as SessionUser;

/** A header-safe file name: letters, digits, dot, dash and underscore only, at most 100 characters. */
export function safeFileName(name: string | null, id: string, mediaType: string): string {
  const ext = mediaType.split("/")[1] ?? "img";
  const base = (name ?? "").replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 100);
  return base && /\.[A-Za-z0-9]+$/.test(base) ? base : `${base || `image-${id.slice(0, 8)}`}.${ext}`;
}

function uuidParam(c: Context, name: string): string {
  const raw = c.req.param(name) ?? "";
  if (!UUID.test(raw)) throw new AttachmentError(404, "Not found");
  return raw;
}

/** Attachment HTTP API (images in chats). Access is the access to the chat the image belongs to. */
export function attachmentRoutes(deps: AttachmentRouteDeps) {
  const app = new Hono<{ Variables: AuthVariables }>();
  const auth = requireUser(deps.jwtSecret);
  const { service } = deps;

  app.onError((err, c) => {
    if (err instanceof AttachmentError) return c.json({ message: err.message }, err.status);
    logger.error({ err, method: c.req.method, path: c.req.path }, "attachment request failed");
    return c.json({ message: "Internal server error" }, 500);
  });

  // The limit applies to the body as it arrives, so chunked bodies without a Content-Length are cut off too.
  const limit = bodyLimit({
    maxSize: MAX_ATTACHMENT_BYTES,
    onError: c => c.json({ message: "Images are limited to 5 MiB" }, 413),
  });

  app.post("/api/v2/chats/:id/attachments", auth, limit, async c => {
    const chatId = uuidParam(c, "id");
    // A declared length over the limit is refused before the body is read.
    const declared = Number(c.req.header("Content-Length") ?? "0");
    if (declared > MAX_ATTACHMENT_BYTES) throw new AttachmentError(413, "Images are limited to 5 MiB");
    const mediaType = (c.req.header("Content-Type") ?? "").split(";")[0].trim().toLowerCase();
    if (!(ATTACHMENT_MEDIA_TYPES as readonly string[]).includes(mediaType)) {
      throw new AttachmentError(415, `Images must be ${ATTACHMENT_MEDIA_TYPES.join(", ")}`);
    }
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    const name = c.req.query("name") || undefined;
    const created = await service.upload(user(c), tokenOf(c), chatId, bytes, mediaType, name);
    return c.json(created, 201);
  });

  app.get("/api/v2/attachments/:id", auth, async c => {
    const id = uuidParam(c, "id");
    const found = await service.get(user(c), tokenOf(c), id);
    return c.body(found.bytes as Uint8Array<ArrayBuffer>, 200, {
      "Content-Type": found.mediaType,
      "Cache-Control": "private, max-age=3600",
      // The bytes are served as the image they are, never sniffed into something else, and shown inline.
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": `inline; filename="${safeFileName(found.name, found.id, found.mediaType)}"`,
    });
  });

  return app;
}

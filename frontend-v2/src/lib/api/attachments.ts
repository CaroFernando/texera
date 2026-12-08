import { ATTACHMENT_MEDIA_TYPES, AttachmentSchema, MAX_ATTACHMENT_BYTES, type Attachment } from "@texera-v2/protocol";
import { getToken, useSession } from "../session";
import { ApiError } from "./client";

/** A file to upload. A browser File carries its name; a plain Blob does not. */
export type UploadFile = Blob & { name?: string };

async function authedFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const token = getToken();
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers });
  } catch {
    throw new ApiError(0, "Could not reach the server", "network_error");
  }
  // Same rule as the JSON client: sign out only the session that sent the request.
  if (res.status === 401 && getToken() === token) useSession.getState().signOut();
  return res;
}

/** Throws the server's error (envelope message and code, or the status) for a non-2xx response. */
async function failure(res: Response): Promise<never> {
  const text = await res.text();
  let envelope: { error?: { message?: unknown; code?: unknown } } | undefined;
  try {
    envelope = JSON.parse(text) as typeof envelope;
  } catch {
    envelope = undefined;
  }
  const message = envelope?.error?.message;
  const code = envelope?.error?.code;
  throw new ApiError(
    res.status,
    typeof message === "string" && message.length > 0
      ? message
      : res.statusText || `Request failed with status ${res.status}`,
    typeof code === "string" ? code : undefined,
  );
}

/**
 * Uploads an image to a chat as its raw bytes. Rejects before sending when the type or size is not
 * one the server accepts (415 / 413), so the composer can show the reason at once.
 */
export async function uploadAttachment(chatId: string, file: UploadFile): Promise<Attachment> {
  if (!(ATTACHMENT_MEDIA_TYPES as readonly string[]).includes(file.type)) {
    throw new ApiError(415, "Only PNG, JPEG, WebP or GIF images can be attached", "unsupported_media_type");
  }
  if (file.size > MAX_ATTACHMENT_BYTES) {
    throw new ApiError(413, "Images can be at most 5 MB", "too_large");
  }
  const query = file.name ? `?name=${encodeURIComponent(file.name)}` : "";
  const res = await authedFetch(`/api/v2/chats/${encodeURIComponent(chatId)}/attachments${query}`, {
    method: "POST",
    headers: { "Content-Type": file.type },
    body: file,
  });
  if (!res.ok) await failure(res);
  const parsed = AttachmentSchema.safeParse(await res.json().catch(() => undefined));
  if (!parsed.success) throw new ApiError(0, "Unexpected response from the attachment upload", "invalid_response");
  return parsed.data;
}

/** The bytes of an attachment. The request needs the bearer token, so an <img> tag cannot load it directly. */
export async function fetchAttachmentBlob(attachmentId: string): Promise<Blob> {
  const res = await authedFetch(`/api/v2/attachments/${encodeURIComponent(attachmentId)}`);
  if (!res.ok) await failure(res);
  return res.blob();
}

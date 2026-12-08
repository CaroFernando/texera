import type { ModelMessage } from "ai";
import { MAX_ATTACHMENT_BYTES, type Part } from "@texera-v2/protocol";

/** A chat message as the agent sees it. Deleted and in-progress agent messages are left out by the caller. */
export interface ConversationMessage {
  id: string;
  createdAt: Date;
  authorKind: "user" | "agent" | "system";
  authorName: string;
  parts: Part[];
}

export interface SummaryState {
  text: string;
  /** The summary covers every message up to and including (createdAt, id). */
  coversThroughId: string;
  coversThroughCreatedAt: Date;
}

/** Folds `older` into `previous` and returns the new summary text. */
export type Compactor = (
  older: ConversationMessage[],
  previous: string | null,
  signal?: AbortSignal,
) => Promise<string>;

export interface ContextInput {
  /** Oldest first. */
  conversation: ConversationMessage[];
  budgetChars: number;
  workflowOutline: string;
  /** Rendered "Changes since your last reply" lines, oldest first. */
  changeLines: string[];
  /** Selected operators, already named. */
  selectionNames: string[];
  catalog: string;
  summary: SummaryState | null;
  compact: Compactor;
  /** The instruction at the end of the final user message. */
  task: string;
  /** The edit mode this turn runs in, shown to the model (see prompts.editModeText). */
  editMode?: string;
  /** For a follow-up turn: the finished run's status, operators and sample rows. */
  runReport?: string;
  /** Bytes of an image part, or null when missing. Without it images go to the model as text only. */
  loadImage?: (attachmentId: string) => Promise<ImagePayload | null>;
  /** Images sent to the model, newest first; the rest appear as "[image: …]" text. Default 4. */
  maxImages?: number;
  /** Larger images are not sent. Default 5 MiB. */
  maxImageBytes?: number;
  /** Cancels compaction along with the turn. */
  abortSignal?: AbortSignal;
}

export interface ImagePayload {
  bytes: Uint8Array;
  mediaType: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
}

export const MAX_CONTEXT_IMAGES = 4;

export interface ContextResult {
  messages: ModelMessage[];
  /** Images sent as image content in this context. */
  imageCount: number;
  /** The summary to use from now on. Differs from the input when compaction ran. */
  summary: SummaryState | null;
  /** Messages that fell out of the window and could not be summarized. */
  omitted: number;
}

export const SUMMARY_MAX_CHARS = 8000;

export function hhmm(d: Date): string {
  return d.toISOString().slice(11, 16);
}

/** Plain text of parts: mentions as @name, operator refs as #label [[op:id]] so the model can cite them, images as [image: alt]. */
export function partsToPlain(parts: Part[], unavailable?: Set<string>): string {
  return parts
    .map(p => {
      if (p.type === "text") return p.text;
      if (p.type === "mention") return `@${p.target.name}`;
      if (p.type === "operatorRef") return `#${p.label} [[op:${p.operatorId}]]`;
      if (unavailable?.has(p.attachmentId)) return "[image unavailable]";
      return `[image${p.alt ? `: ${p.alt}` : ""}]`;
    })
    .join("")
    .trim();
}

export function renderLine(m: ConversationMessage, unavailable?: Set<string>): string {
  return `${m.authorName} (${hhmm(m.createdAt)}): ${partsToPlain(m.parts, unavailable)}`;
}

/** True when the summary already covers this message. */
export function coveredBy(m: ConversationMessage, s: SummaryState | null): boolean {
  if (!s) return false;
  const t = m.createdAt.getTime();
  const c = s.coversThroughCreatedAt.getTime();
  if (t !== c) return t < c;
  return m.id <= s.coversThroughId;
}

function contextBlocks(input: ContextInput): string {
  const changes = input.changeLines.length > 0 ? input.changeLines.join("\n") : "(none)";
  const selection = input.selectionNames.length > 0 ? input.selectionNames.join(", ") : "(none)";
  return [
    `<workflow>\n${input.workflowOutline}\n</workflow>`,
    `<changes_since_your_last_reply>\n${changes}\n</changes_since_your_last_reply>`,
    `<selected_operators>${selection}</selected_operators>`,
    ...(input.runReport ? [`<run_finished>\n${input.runReport}\n</run_finished>`] : []),
    `<edit_mode>\n${input.editMode ?? "Edit mode: read-only (you cannot change the workflow in this turn)"}\n</edit_mode>`,
    `<operator_catalog>\n${input.catalog}\n</operator_catalog>`,
  ].join("\n\n");
}

/**
 * Builds the model messages for one turn. The newest messages stay verbatim; when the conversation does not fit
 * the budget, the older ones are folded into the chat summary (compacted incrementally, once per message).
 * Agent replies become assistant messages; everything else is a transcript in "Name (hh:mm): text" lines.
 */
export async function buildContext(input: ContextInput): Promise<ContextResult> {
  const { conversation } = input;
  const blocks = contextBlocks(input);
  const available = input.budgetChars - blocks.length - input.task.length - SUMMARY_MAX_CHARS;

  // Walk from the newest message backwards while the transcript fits. The newest message always stays.
  let used = 0;
  let start = conversation.length;
  for (let i = conversation.length - 1; i >= 0; i--) {
    const len = renderLine(conversation[i]).length + 1;
    if (start < conversation.length && used + len > available) break;
    used += len;
    start = i;
  }
  const kept = conversation.slice(start);
  const older = conversation.slice(0, start);

  let summary = input.summary;
  let omitted = 0;
  if (older.length > 0) {
    const pending = older.filter(m => !coveredBy(m, summary));
    if (pending.length > 0) {
      const last = pending[pending.length - 1];
      try {
        const text = (await input.compact(pending, summary?.text ?? null, input.abortSignal)).trim();
        if (text) {
          summary = { text, coversThroughId: last.id, coversThroughCreatedAt: last.createdAt };
        } else {
          omitted = pending.length;
        }
      } catch {
        omitted = pending.length;
      }
    }
  }

  const messages: ModelMessage[] = [];
  if (summary) {
    messages.push({
      role: "user",
      content: `Summary of the earlier conversation in this chat:\n${summary.text.slice(0, SUMMARY_MAX_CHARS)}`,
    });
  }

  // The newest images in the kept messages go to the model as image content (at most maxImages that can be sent;
  // oversized or missing ones do not count). The rest stay "[image: …]" text.
  const maxImages = input.maxImages ?? MAX_CONTEXT_IMAGES;
  const maxBytes = input.maxImageBytes ?? MAX_ATTACHMENT_BYTES;
  const payloads = new Map<string, ImagePayload | null>();
  const wanted = new Set<string>();
  for (let i = kept.length - 1; i >= 0 && wanted.size < maxImages; i--) {
    for (const p of kept[i].parts) {
      if (p.type !== "image" || wanted.size >= maxImages) continue;
      if (!payloads.has(p.attachmentId)) {
        const got = input.loadImage ? await input.loadImage(p.attachmentId).catch(() => null) : null;
        payloads.set(p.attachmentId, got && got.bytes.length <= maxBytes ? got : null);
      }
      if (payloads.get(p.attachmentId)) wanted.add(`${kept[i].id}:${p.attachmentId}`);
    }
  }
  let imageCount = 0;

  // Images that were wanted but could not be loaded (other chat, missing, too large) read as unavailable.
  const unavailable = new Set([...payloads].filter(([, v]) => v === null).map(([k]) => k));
  let userLines: string[] = [];
  let userImages: ImagePayload[] = [];
  const flushUser = () => {
    if (userLines.length === 0) return;
    const text = userLines.join("\n");
    if (userImages.length === 0) {
      messages.push({ role: "user", content: text });
    } else {
      messages.push({
        role: "user",
        content: [
          { type: "text", text },
          ...userImages.map(img => ({ type: "image" as const, image: img.bytes, mediaType: img.mediaType })),
        ],
      });
    }
    userLines = [];
    userImages = [];
  };
  for (const m of kept) {
    if (m.authorKind === "agent") {
      flushUser();
      const text = partsToPlain(m.parts);
      if (text) messages.push({ role: "assistant", content: text });
    } else {
      userLines.push(renderLine(m, unavailable));
      for (const p of m.parts) {
        if (p.type !== "image" || !wanted.has(`${m.id}:${p.attachmentId}`)) continue;
        const payload = payloads.get(p.attachmentId);
        if (payload) {
          userImages.push(payload);
          imageCount++;
        }
      }
    }
  }
  flushUser();

  const finalText = `${blocks}\n\n${input.task}`;
  const last = messages[messages.length - 1];
  if (last && last.role === "user" && typeof last.content === "string") {
    last.content = `${last.content}\n\n${finalText}`;
  } else {
    messages.push({ role: "user", content: finalText });
  }

  return {
    messages,
    imageCount,
    summary,
    omitted,
  };
}

/** The same messages with images removed (the retry when a provider refuses images). */
export function withoutImages(messages: ModelMessage[]): ModelMessage[] {
  return messages.map(m => {
    if (m.role !== "user" || typeof m.content === "string") return m;
    const text = m.content.flatMap(p => (p.type === "text" ? [p.text] : [])).join("\n");
    return { role: "user", content: text };
  });
}

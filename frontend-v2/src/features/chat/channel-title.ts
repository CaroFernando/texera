import { CHAT_TITLE } from "@texera-v2/protocol";

export const CHANNEL_TITLE_MAX = 80;

/** Error message for an invalid channel name, or null when it is valid. */
export function validateChannelTitle(raw: string): string | null {
  const title = raw.trim();
  if (title.length === 0) return "Name is required";
  if (title.length > CHANNEL_TITLE_MAX) return `Keep it under ${CHANNEL_TITLE_MAX} characters`;
  if (title.startsWith("#")) return "Names cannot start with #";
  return null;
}

/** Error message for a chat title (private chat rename), or null. Same rules as the protocol's CHAT_TITLE. */
export function validateChatTitle(raw: string): string | null {
  const problem = validateChannelTitle(raw);
  if (problem) return problem;
  return CHAT_TITLE.safeParse(raw).success ? null : "Titles cannot start with # or a space";
}

export const CHANNEL_TITLE_MAX = 80;

/** Error message for an invalid channel name, or null when it is valid. */
export function validateChannelTitle(raw: string): string | null {
  const title = raw.trim();
  if (title.length === 0) return "Name is required";
  if (title.length > CHANNEL_TITLE_MAX) return `Keep it under ${CHANNEL_TITLE_MAX} characters`;
  if (title.startsWith("#")) return "Names cannot start with #";
  return null;
}

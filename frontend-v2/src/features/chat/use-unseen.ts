import { useState } from "react";
import { isAgentActive, type Message } from "@texera-v2/protocol";

/**
 * Counts the messages that arrived after the reader left the bottom, and whether an agent reply is active.
 * The count resets when the reader is back at the bottom.
 */
export function useUnseenMessages(messages: Message[], following: boolean): { count: number; replying: boolean } {
  const [leftAt, setLeftAt] = useState<string | null>(null);
  const lastId = messages[messages.length - 1]?.id ?? null;
  // Adjust state during render (React's "storing information from previous renders" pattern).
  if (following && leftAt !== null) setLeftAt(null);
  else if (!following && leftAt === null && lastId !== null) setLeftAt(lastId);

  const index = leftAt === null ? -1 : messages.findIndex(m => m.id === leftAt);
  const count = index < 0 ? 0 : messages.length - 1 - index;
  const replying = messages.some(m => m.author.kind === "agent" && isAgentActive(m.agent?.status));
  return { count, replying };
}

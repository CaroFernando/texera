import { generateText, type LanguageModel } from "ai";
import { renderLine, type Compactor } from "./context";

export const COMPACTION_SYSTEM = `You keep a running summary of a research team's group chat for the assistant that answers in it.
Keep decisions, open questions, named operators, and workflow changes people made. Drop greetings and small talk.
Write plain prose or short bullets, under 300 words. Do not address anyone.`;

export const COMPACTION_INPUT_CHARS = 24000;

/**
 * Summarizes older chat messages with the same model that answers the chat. The newest part of the input is kept
 * when the input is too long, because the messages nearest the cut are the ones the summary must not lose.
 */
export function createCompactor(model: LanguageModel, maxInputChars = COMPACTION_INPUT_CHARS): Compactor {
  return async (older, previous, signal) => {
    let transcript = older.map(m => renderLine(m)).join("\n");
    if (transcript.length > maxInputChars) transcript = transcript.slice(transcript.length - maxInputChars);
    const prompt = [
      previous ? `Current summary:\n${previous}` : "Current summary: (none yet)",
      `New messages to fold in:\n${transcript}`,
      "Write the updated summary.",
    ].join("\n\n");
    const { text } = await generateText({
      model,
      system: COMPACTION_SYSTEM,
      prompt,
      maxOutputTokens: 600,
      abortSignal: signal,
    });
    return text.trim();
  };
}

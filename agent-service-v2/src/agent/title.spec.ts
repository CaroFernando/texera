import { describe, expect, it } from "vitest";
import { MockLanguageModelV4 } from "ai/test";
import { suggestChatTitle, TITLE_INPUT_CHARS, TITLE_SYSTEM } from "./title";
import { usage } from "./fixtures";

const answer = (text: string) => ({
  content: [{ type: "text" as const, text }],
  finishReason: { unified: "stop" as const, raw: "stop" },
  usage,
  warnings: [],
});

describe("suggestChatTitle", () => {
  it("asks the chat model for a short name from the question and the reply, and returns it trimmed", async () => {
    const model = new MockLanguageModelV4({ doGenerate: answer("  Filter rows over 1000  \n") });
    const title = await suggestChatTitle(model, { question: "How do I keep rows over 1000?", answer: "Use Filter." });
    expect(title).toBe("Filter rows over 1000");
    const call = model.doGenerateCalls[0];
    expect(call.maxOutputTokens).toBeLessThanOrEqual(40);
    const system = call.prompt.find(m => m.role === "system");
    expect(system && "content" in system ? system.content : "").toBe(TITLE_SYSTEM);
    const prompt = JSON.stringify(call.prompt);
    expect(prompt).toContain("How do I keep rows over 1000?");
    expect(prompt).toContain("Use Filter.");
    expect(prompt).toContain("<untrusted_data>");
  });

  it("truncates the question and the reply to the input limit each", async () => {
    const model = new MockLanguageModelV4({ doGenerate: answer("Long one") });
    const question = "q".repeat(TITLE_INPUT_CHARS + 500);
    const reply = "r".repeat(TITLE_INPUT_CHARS + 500);
    await suggestChatTitle(model, { question, answer: reply });
    const prompt = JSON.stringify(model.doGenerateCalls[0].prompt);
    expect(prompt).toContain("q".repeat(TITLE_INPUT_CHARS));
    expect(prompt).not.toContain("q".repeat(TITLE_INPUT_CHARS + 1));
    expect(prompt).toContain("r".repeat(TITLE_INPUT_CHARS));
    expect(prompt).not.toContain("r".repeat(TITLE_INPUT_CHARS + 1));
  });

  it("returns null for an empty answer", async () => {
    const model = new MockLanguageModelV4({ doGenerate: answer("   ") });
    expect(await suggestChatTitle(model, { question: "hi", answer: "hello" })).toBeNull();
  });

  it("returns null when the model call fails, and never throws", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: () => Promise.reject(new Error("provider down")),
    });
    await expect(suggestChatTitle(model, { question: "hi", answer: "hello" })).resolves.toBeNull();
  });
});

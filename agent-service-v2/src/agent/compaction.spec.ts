import { describe, expect, it } from "vitest";
import { MockLanguageModelV4 } from "ai/test";
import { createCompactor } from "./compaction";
import { usage } from "./fixtures";
import type { ConversationMessage } from "./context";

describe("createCompactor", () => {
  it("summarizes the older messages with the chat model, starting from the previous summary", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: {
        content: [{ type: "text", text: "  The team is comparing two filters.  " }],
        finishReason: { unified: "stop", raw: "stop" },
        usage,
        warnings: [],
      },
    });
    const older: ConversationMessage[] = [
      {
        id: "1",
        createdAt: new Date("2026-12-01T10:00:00Z"),
        authorKind: "user",
        authorName: "Ana",
        parts: [{ type: "text", text: "Try filter A" }],
      },
    ];
    const compact = createCompactor(model);
    expect(await compact(older, null)).toBe("The team is comparing two filters.");
    const prompt = JSON.stringify(model.doGenerateCalls[0].prompt);
    expect(prompt).toContain("Current summary: (none yet)");
    expect(prompt).toContain("Ana (10:00): Try filter A");

    await compact(older, "earlier");
    expect(JSON.stringify(model.doGenerateCalls[1].prompt)).toContain("Current summary:\\nearlier");
  });
});

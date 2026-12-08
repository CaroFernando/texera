import { describe, expect, it } from "vitest";
import { createChatModel, resolveModelId } from "./llm";

describe("resolveModelId", () => {
  it("prefers LLM_MODEL over the profile model", () => {
    expect(resolveModelId("grok-4", "gpt-4o-mini")).toBe("grok-4");
  });

  it("falls back to the profile model when LLM_MODEL is unset or blank", () => {
    expect(resolveModelId(undefined, "gpt-4o-mini")).toBe("gpt-4o-mini");
    expect(resolveModelId("   ", "gpt-4o-mini")).toBe("gpt-4o-mini");
  });
});

describe("createChatModel", () => {
  it("builds a chat model for the given model id on any OpenAI-compatible endpoint", () => {
    const model = createChatModel(
      { baseURL: "https://api.x.ai/v1", apiKey: "test-key", providerName: "xai" },
      "grok-test",
    );
    expect(model.modelId).toBe("grok-test");
    expect(model.provider).toContain("xai");
  });
});

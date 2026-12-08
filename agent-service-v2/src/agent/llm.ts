import { createOpenAICompatible } from "@ai-sdk/openai-compatible";

export interface LlmConfig {
  baseURL: string;
  apiKey: string;
  providerName: string;
}

/** LLM_MODEL overrides the profile's model. A blank LLM_MODEL counts as unset. */
export function resolveModelId(envModel: string | undefined, profileModel: string): string {
  const fromEnv = envModel?.trim();
  return fromEnv ? fromEnv : profileModel;
}

/**
 * A chat model behind any OpenAI-compatible endpoint (LiteLLM, xAI, OpenAI, Ollama, vLLM, ...).
 * Nothing else in the agent knows which provider serves the model.
 */
export function createChatModel(cfg: LlmConfig, modelId: string) {
  const provider = createOpenAICompatible({ name: cfg.providerName, baseURL: cfg.baseURL, apiKey: cfg.apiKey });
  return provider.chatModel(modelId);
}

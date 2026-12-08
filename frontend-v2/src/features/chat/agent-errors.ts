/** Friendly text for the agent's error codes. Unknown codes fall back to a generic message. */
const AGENT_ERROR_TEXT: Record<string, string> = {
  interrupted: "Texera was restarted while answering. Please ask again.",
  llm_unreachable: "Couldn't reach the language model.",
  llm_error: "The language model returned an error.",
  prepare_failed: "Couldn't prepare the workflow context.",
  internal: "Something went wrong.",
  unknown: "Something went wrong.",
};

export function agentErrorText(code: string | undefined): string {
  return (code && AGENT_ERROR_TEXT[code]) || "Something went wrong.";
}

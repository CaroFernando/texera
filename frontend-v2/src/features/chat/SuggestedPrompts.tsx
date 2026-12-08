import { Sparkles } from "lucide-react";
import { suggestedPrompts } from "./prompts";

export interface SuggestedPromptsProps {
  /** Label of the operator the user is asking about; switches the prompts to match. */
  selectionLabel?: string;
  onAsk: (text: string) => void;
  disabled?: boolean;
}

/** Chips with starter questions for the agent. Clicking one calls onAsk with its text. */
export function SuggestedPrompts({ selectionLabel, onAsk, disabled = false }: SuggestedPromptsProps) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {suggestedPrompts(selectionLabel).map(prompt => (
        <button
          key={prompt}
          type="button"
          disabled={disabled}
          onClick={() => onAsk(prompt)}
          className="flex cursor-pointer items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-[12px] text-ink-2 hover:border-agent hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Sparkles size={12} className="text-agent" aria-hidden="true" />
          {prompt}
        </button>
      ))}
    </div>
  );
}

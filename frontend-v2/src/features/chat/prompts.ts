export function suggestedPrompts(selectionLabel?: string): string[] {
  if (selectionLabel) {
    return [
      `Explain what ${selectionLabel} does`,
      `Why does ${selectionLabel} output this many rows?`,
      "Suggest a simpler way to do this",
    ];
  }
  return ["Explain this workflow", "What changed recently?", "What should we check next?"];
}

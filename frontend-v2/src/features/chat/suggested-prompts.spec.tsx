import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SuggestedPrompts } from "./SuggestedPrompts";
import { suggestedPrompts } from "./prompts";

describe("SuggestedPrompts", () => {
  it("offers workflow-level prompts without a selection", () => {
    expect(suggestedPrompts()).toEqual([
      "Explain this workflow",
      "What changed recently?",
      "What should we check next?",
    ]);
  });

  it("offers operator-specific prompts with a selection", () => {
    expect(suggestedPrompts("Filter")).toEqual([
      "Explain what Filter does",
      "Why does Filter output this many rows?",
      "Suggest a simpler way to do this",
    ]);
  });

  it("calls onAsk with the clicked prompt", async () => {
    const user = userEvent.setup();
    const onAsk = vi.fn();
    render(<SuggestedPrompts selectionLabel="Filter" onAsk={onAsk} />);
    await user.click(screen.getByRole("button", { name: "Explain what Filter does" }));
    expect(onAsk).toHaveBeenCalledWith("Explain what Filter does");
  });

  it("disables every chip when disabled", () => {
    render(<SuggestedPrompts onAsk={vi.fn()} disabled />);
    for (const button of screen.getAllByRole("button")) expect(button).toBeDisabled();
  });
});

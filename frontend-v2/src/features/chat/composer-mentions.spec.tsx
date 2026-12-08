import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Composer, type ComposerProps } from "./Composer";
import { PRIVATE_COMPOSER_PLACEHOLDER } from "./PrivateChatIntro";
import { MEMBERS } from "./test-helpers";

function renderComposer(overrides: Partial<ComposerProps> = {}) {
  const props: ComposerProps = {
    members: MEMBERS,
    agents: [],
    operators: [{ id: "op-1", label: "Filter" }],
    onSend: vi.fn(),
    ...overrides,
  };
  render(<Composer {...props} />);
  return screen.getByRole("textbox");
}

describe("Composer with mentions off (private chat)", () => {
  it("offers no @ people or agents", async () => {
    const user = userEvent.setup();
    const box = renderComposer({ mentions: false, placeholder: PRIVATE_COMPOSER_PLACEHOLDER });
    expect(box).toHaveAttribute("placeholder", "Ask Texera anything about this workflow");
    await user.type(box, "@");
    expect(screen.queryByRole("option")).toBeNull();
    await user.type(box, "Ben");
    expect(screen.queryByRole("option")).toBeNull();
  });

  it("still offers the # operator popup", async () => {
    const user = userEvent.setup();
    const box = renderComposer({ mentions: false });
    await user.type(box, "#Fil");
    expect(screen.getByRole("option", { name: /Filter/ })).toBeInTheDocument();
  });

  it("keeps the @ popup by default", async () => {
    const user = userEvent.setup();
    const box = renderComposer({ agents: [{ handle: "texera", name: "Texera" }] });
    await user.type(box, "@");
    expect(screen.getByRole("option", { name: /Texera/ })).toBeInTheDocument();
  });
});

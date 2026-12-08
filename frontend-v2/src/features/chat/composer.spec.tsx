import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Composer, type ComposerProps } from "./Composer";
import { MEMBERS } from "./test-helpers";

const AGENTS = [{ handle: "texera", name: "Texera" }];
const OPERATORS = [
  { id: "op-1", label: "Filter" },
  { id: "op-2", label: "Join" },
];

function renderComposer(overrides: Partial<ComposerProps> = {}) {
  const props: ComposerProps = {
    members: MEMBERS,
    agents: AGENTS,
    operators: OPERATORS,
    onSend: vi.fn(),
    ...overrides,
  };
  render(<Composer {...props} />);
  return { onSend: props.onSend as ReturnType<typeof vi.fn>, box: screen.getByRole("textbox") };
}

describe("Composer", () => {
  it("opens the @ popup, inserts a mention on Enter and sends it as a mention part", async () => {
    const user = userEvent.setup();
    const { onSend, box } = renderComposer();

    await user.type(box, "@an");
    expect(screen.getByRole("option", { name: /Ana Ruiz/ })).toBeInTheDocument();
    await user.keyboard("{Enter}");
    expect(box).toHaveValue("@Ana Ruiz ");

    await user.type(box, "hello");
    await user.keyboard("{Enter}");
    expect(onSend).toHaveBeenCalledWith(
      [
        { type: "mention", target: { kind: "user", uid: 1, name: "Ana Ruiz" } },
        { type: "text", text: " hello" },
      ],
      { alsoToChannel: false },
    );
  });

  it("lists agents before people in the @ popup", async () => {
    const user = userEvent.setup();
    const { box } = renderComposer();
    await user.type(box, "@");
    const names = screen.getAllByRole("option").map(o => o.textContent ?? "");
    expect(names[0]).toContain("Texera");
    expect(names[0]).toContain("agent");
    expect(names[1]).toContain("Ana Ruiz");
  });

  it("moves the active option with arrow keys", async () => {
    const user = userEvent.setup();
    const { box } = renderComposer();
    await user.type(box, "@");
    await user.keyboard("{ArrowDown}{Enter}");
    expect(box).toHaveValue("@Ana Ruiz ");
  });

  it("turns # into an operator reference part", async () => {
    const user = userEvent.setup();
    const { onSend, box } = renderComposer();
    await user.type(box, "#Fil");
    await user.keyboard("{Enter}");
    expect(box).toHaveValue("#Filter ");
    await user.keyboard("{Enter}");
    expect(onSend).toHaveBeenCalledWith([{ type: "operatorRef", operatorId: "op-1", label: "Filter" }], {
      alsoToChannel: false,
    });
  });

  it("closes the popup on Escape without sending", async () => {
    const user = userEvent.setup();
    const { onSend, box } = renderComposer();
    await user.type(box, "@an");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("option")).toBeNull();
    expect(onSend).not.toHaveBeenCalled();
  });

  it("inserts a newline on Shift+Enter and sends on Enter", async () => {
    const user = userEvent.setup();
    const { onSend, box } = renderComposer();
    await user.type(box, "a");
    await user.keyboard("{Shift>}{Enter}{/Shift}");
    await user.type(box, "b");
    expect(box).toHaveValue("a\nb");
    expect(onSend).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");
    expect(onSend).toHaveBeenCalledWith([{ type: "text", text: "a\nb" }], { alsoToChannel: false });
  });

  it("does nothing on Enter when empty or whitespace-only", async () => {
    const user = userEvent.setup();
    const { onSend, box } = renderComposer();
    await user.keyboard("{Enter}");
    await user.type(box, "   ");
    await user.keyboard("{Enter}");
    expect(onSend).not.toHaveBeenCalled();
  });

  it("clears the text after sending", async () => {
    const user = userEvent.setup();
    const { box } = renderComposer();
    await user.type(box, "hi");
    await user.keyboard("{Enter}");
    expect(box).toHaveValue("");
  });

  it("sends a removed token as plain text", async () => {
    const user = userEvent.setup();
    const { onSend, box } = renderComposer();
    await user.type(box, "@an");
    await user.keyboard("{Enter}");
    await user.clear(box);
    await user.type(box, "plain");
    await user.keyboard("{Enter}");
    expect(onSend).toHaveBeenCalledWith([{ type: "text", text: "plain" }], { alsoToChannel: false });
  });

  it("shows the selection chips and clears them", async () => {
    const user = userEvent.setup();
    const onClearSelection = vi.fn();
    renderComposer({ selection: [{ id: "op-1", label: "Filter" }], onClearSelection });
    expect(screen.getByText("asking about")).toBeInTheDocument();
    expect(screen.getByText("Filter")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(onClearSelection).toHaveBeenCalledTimes(1);
  });

  it("blocks typing and sending when disabled", () => {
    renderComposer({ disabled: true });
    expect(screen.getByRole("textbox")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });

  it("sends alsoToChannel when the box is checked", async () => {
    const user = userEvent.setup();
    const { onSend, box } = renderComposer({ showAlsoToChannel: true, channelName: "general" });
    await user.click(screen.getByRole("checkbox"));
    await user.type(box, "x");
    await user.keyboard("{Enter}");
    expect(onSend).toHaveBeenCalledWith([{ type: "text", text: "x" }], { alsoToChannel: true });
  });

  it("throttles onTyping to one call within the window", async () => {
    const user = userEvent.setup();
    const onTyping = vi.fn();
    const { box } = renderComposer({ onTyping });
    await user.type(box, "abc");
    expect(onTyping).toHaveBeenCalledTimes(1);
  });

  it("keeps the draft while a promised send is pending, then clears it on success", async () => {
    const user = userEvent.setup();
    let resolve!: () => void;
    const onSend = vi.fn(() => new Promise<void>(r => (resolve = r)));
    const { box } = renderComposer({ onSend });
    await user.type(box, "hello");
    await user.keyboard("{Enter}");
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(box).toHaveValue("hello");
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    expect(screen.getByRole("status", { name: "Sending" })).toBeInTheDocument();
    // Enter while pending does not send again.
    await user.keyboard("{Enter}");
    expect(onSend).toHaveBeenCalledTimes(1);
    resolve();
    await vi.waitFor(() => expect(box).toHaveValue(""));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps the draft and shows an inline error when the promised send fails", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn(() => Promise.reject(new Error("network down")));
    const { box } = renderComposer({ onSend });
    await user.type(box, "hello");
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't send. Try again. network down");
    expect(box).toHaveValue("hello");
    // Editing clears the error.
    await user.type(box, "!");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("clears the draft immediately for a synchronous onSend", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    const { box } = renderComposer({ onSend });
    await user.type(box, "hi");
    await user.keyboard("{Enter}");
    expect(box).toHaveValue("");
    expect(screen.queryByRole("status", { name: "Sending" })).toBeNull();
  });
});

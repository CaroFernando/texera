import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AgentMeta, AgentStep, Message } from "@texera-v2/protocol";
import { MessageItem, type MessageItemProps } from "./MessageItem";
import { makeMessage } from "./test-helpers";

const operatorName = (id: string) => (id === "op-1" ? "Filter" : undefined);

const step = (over: Partial<AgentStep> & { id: string; label: string }): AgentStep => ({
  kind: "tool",
  state: "done",
  ...over,
});

function agentMessage(
  agent: Partial<AgentMeta> & Pick<AgentMeta, "status">,
  parts = [{ type: "text" as const, text: "Here is **the** answer." }],
): Message {
  return makeMessage({
    id: "a1",
    author: { kind: "agent", handle: "texera", name: "Texera" },
    parts,
    agent: { turnId: "turn-1", steps: [], ...agent },
  });
}

function renderAgent(message: Message, overrides: Partial<MessageItemProps> = {}) {
  const props: MessageItemProps = {
    message,
    meUid: 1,
    operatorName,
    onReact: vi.fn(),
    ...overrides,
  };
  render(<MessageItem {...props} />);
  return props;
}

describe("agent messages", () => {
  it("shows Thinking… while no steps exist yet", () => {
    renderAgent(agentMessage({ status: "thinking" }));
    expect(screen.getByText("Thinking…")).toBeInTheDocument();
  });

  it("shows the running step and expands the step list while working", () => {
    renderAgent(
      agentMessage({
        status: "working",
        steps: [
          step({ id: "s1", label: "Read Filter's properties", state: "done" }),
          step({ id: "s2", label: "Check the schema", state: "running" }),
        ],
      }),
    );
    expect(screen.getByText("Working… Check the schema")).toBeInTheDocument();
    expect(screen.getByText("Read Filter's properties")).toBeInTheDocument();
    expect(screen.getByText("Check the schema")).toBeInTheDocument();
  });

  it("counts only actions as steps and shows notes as plain remarks without a status icon", async () => {
    const user = userEvent.setup();
    renderAgent(
      agentMessage({
        status: "done",
        steps: [
          step({ id: "n1", kind: "note", label: "Let me check the filter." }),
          step({ id: "s1", label: "Looked at Filter" }),
        ],
      }),
    );
    await user.click(screen.getByRole("button", { name: "Worked through 1 step" }));
    expect(screen.getByText("Let me check the filter.")).toBeInTheDocument();
    expect(screen.getAllByLabelText("Done")).toHaveLength(1);
  });

  it("collapses finished steps and expands them on toggle", async () => {
    const user = userEvent.setup();
    renderAgent(
      agentMessage({
        status: "done",
        steps: [step({ id: "s1", label: "Read Filter" }), step({ id: "s2", label: "Ran a check", state: "error" })],
      }),
    );
    const toggle = screen.getByRole("button", { name: "Worked through 2 steps" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Read Filter")).toBeNull();
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Read Filter")).toBeInTheDocument();
    expect(screen.getByLabelText("Failed")).toBeInTheDocument();
  });

  it("hides the steps line for a finished turn with no steps", () => {
    renderAgent(agentMessage({ status: "done", steps: [] }));
    expect(screen.queryByRole("button", { name: /Worked through/ })).toBeNull();
  });

  it("shows a caret while the text is streaming", () => {
    const { container } = render(
      <MessageItem
        message={agentMessage({ status: "streaming" })}
        meUid={1}
        operatorName={operatorName}
        onReact={vi.fn()}
      />,
    );
    expect(container.querySelector(".animate-pulse")).not.toBeNull();
    expect(screen.getByText("the")).toBeInTheDocument();
  });

  it("does not show a caret once the turn is done", () => {
    const { container } = render(
      <MessageItem
        message={agentMessage({ status: "done" })}
        meUid={1}
        operatorName={operatorName}
        onReact={vi.fn()}
      />,
    );
    expect(container.querySelector(".animate-pulse")).toBeNull();
  });

  it("shows the error line for a failed turn", () => {
    renderAgent(agentMessage({ status: "failed", error: "llm_error" }, []));
    expect(screen.getByRole("alert")).toHaveTextContent("The language model returned an error.");
    expect(screen.getByRole("alert")).toHaveClass("text-err");
  });

  it("maps agent error codes to friendly text when the message has no text", () => {
    renderAgent(agentMessage({ status: "failed", error: "llm_unreachable" }, []));
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't reach the language model.");
    expect(screen.queryByText("llm_unreachable")).toBeNull();
  });

  it("maps interrupted and unknown codes, falling back to a generic message", () => {
    const { unmount } = render(
      <MessageItem
        message={agentMessage({ status: "failed", error: "interrupted" }, [])}
        meUid={1}
        operatorName={operatorName}
        onReact={vi.fn()}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Texera was restarted while answering. Please ask again.");
    unmount();
    renderAgent(agentMessage({ status: "failed", error: "some_new_code" }, []));
    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong.");
    expect(screen.queryByText("some_new_code")).toBeNull();
  });

  it("does not show the error line when the message already has text", () => {
    renderAgent(agentMessage({ status: "failed", error: "llm_error" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("the")).toBeInTheDocument();
  });

  it("shows a muted Stopped note for a cancelled turn", () => {
    renderAgent(agentMessage({ status: "cancelled" }));
    expect(screen.getByText("Stopped.")).toHaveClass("italic");
  });

  it("offers Stop while active and calls onStopAgent with the turn id", async () => {
    const user = userEvent.setup();
    const onStopAgent = vi.fn();
    renderAgent(agentMessage({ status: "working", steps: [] }), { onStopAgent });
    await user.click(screen.getByRole("button", { name: "Stop" }));
    expect(onStopAgent).toHaveBeenCalledWith("turn-1");
  });

  it("hides Stop once the turn is finished", () => {
    renderAgent(agentMessage({ status: "done" }), { onStopAgent: vi.fn() });
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
  });

  it("renders step operator chips that hover and select the operator", async () => {
    const user = userEvent.setup();
    const onHoverOperators = vi.fn();
    const onSelectOperator = vi.fn();
    renderAgent(
      agentMessage({
        status: "done",
        steps: [step({ id: "s1", label: "Read Filter", operatorIds: ["op-1"] })],
      }),
      { onHoverOperators, onSelectOperator },
    );
    await user.click(screen.getByRole("button", { name: "Worked through 1 step" }));
    const chip = screen.getByRole("button", { name: "Filter" });
    await user.hover(chip);
    expect(onHoverOperators).toHaveBeenLastCalledWith(["op-1"]);
    await user.click(chip);
    expect(onSelectOperator).toHaveBeenCalledWith("op-1");
  });

  it("gives agent messages no edit or delete actions, but keeps reactions and reply in thread", async () => {
    const user = userEvent.setup();
    const onOpenThread = vi.fn();
    renderAgent(agentMessage({ status: "done" }), { onEdit: vi.fn(), onDelete: vi.fn(), onOpenThread });
    expect(screen.queryByRole("button", { name: "More actions" })).toBeNull();
    expect(screen.getByRole("button", { name: "React with 👍" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Reply in thread" }));
    expect(onOpenThread).toHaveBeenCalled();
  });

  it("renders the proposal slot below the agent text when the turn produced a proposal", () => {
    const message = agentMessage({ status: "done", proposalId: "p-1" });
    renderAgent(message, { renderProposal: id => <div data-testid="slot">proposal {id}</div> });
    expect(screen.getByTestId("slot")).toHaveTextContent("proposal p-1");
  });

  it("does not render the proposal slot without a proposal id", () => {
    renderAgent(agentMessage({ status: "done" }), { renderProposal: () => <div data-testid="slot" /> });
    expect(screen.queryByTestId("slot")).toBeNull();
  });

  it("renders the run slot under the agent text when the turn has a run", () => {
    const message = agentMessage({ status: "done", runId: "run-1", proposalId: "p-1" });
    renderAgent(message, {
      renderRun: id => <div data-testid="run-slot">run {id}</div>,
      renderProposal: id => <div data-testid="proposal-slot">proposal {id}</div>,
    });
    expect(screen.getByTestId("run-slot")).toHaveTextContent("run run-1");
    expect(screen.getByTestId("proposal-slot")).toHaveTextContent("proposal p-1");
  });
});

describe("agent follow-up slots", () => {
  it("renders renderFollowUp once per id in agent.followUpIds, after the proposal card", () => {
    const message = agentMessage({ status: "done", proposalId: "p-1", followUpIds: ["f-1", "f-2"] });
    renderAgent(message, {
      renderProposal: id => <div data-testid="proposal-slot">proposal {id}</div>,
      renderFollowUp: id => <div data-testid="followup-slot">follow-up {id}</div>,
    });
    const slots = screen.getAllByTestId("followup-slot");
    expect(slots.map(s => s.textContent)).toEqual(["follow-up f-1", "follow-up f-2"]);
    const proposal = screen.getByTestId("proposal-slot");
    expect(proposal.compareDocumentPosition(slots[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("renders nothing for follow-ups when no ids are present", () => {
    renderAgent(agentMessage({ status: "done" }), { renderFollowUp: () => <div data-testid="followup-slot" /> });
    expect(screen.queryByTestId("followup-slot")).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import type { Message } from "@texera-v2/protocol";
import { useArrivals } from "./use-arrivals";
import { makeMessage } from "./test-helpers";

function Rows({ messages }: { messages: Message[] }) {
  const isArrival = useArrivals(messages);
  return (
    <div>
      {messages.map(m => (
        <div key={m.id} data-testid={m.id} className={isArrival(m.id) ? "arrived" : undefined}>
          {m.id}
        </div>
      ))}
    </div>
  );
}

const m = (id: string, text = "hi") => makeMessage({ id, parts: [{ type: "text", text }] });

describe("useArrivals", () => {
  it("does not mark the initial page", () => {
    render(<Rows messages={[m("a"), m("b")]} />);
    expect(screen.getByTestId("a")).not.toHaveClass("arrived");
    expect(screen.getByTestId("b")).not.toHaveClass("arrived");
  });

  it("marks messages appended after the first render, and keeps the mark through later updates", () => {
    const { rerender } = render(<Rows messages={[m("a"), m("b")]} />);
    rerender(<Rows messages={[m("a"), m("b"), m("c")]} />);
    expect(screen.getByTestId("c")).toHaveClass("arrived");
    rerender(<Rows messages={[m("a"), m("b"), m("c", "changed text")]} />);
    expect(screen.getByTestId("c")).toHaveClass("arrived");
  });

  it("does not mark older messages prepended later", () => {
    const { rerender } = render(<Rows messages={[m("b"), m("c")]} />);
    rerender(<Rows messages={[m("a"), m("b"), m("c")]} />);
    expect(screen.getByTestId("a")).not.toHaveClass("arrived");
  });
});

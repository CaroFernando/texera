import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MessageList, type MessageListProps } from "./MessageList";
import { installFakeScroll } from "./fake-scroll";
import { makeMessage } from "./test-helpers";

const base: MessageListProps = { messages: [], meUid: 1, operatorName: () => undefined, onReact: vi.fn() };
const msg = (id: string) => makeMessage({ id, parts: [{ type: "text", text: `text ${id}` }] });
const rowOf = (id: string) => document.querySelector(`[data-message-id="${id}"]`);
const scrollBox = () => screen.getByLabelText("Messages");

let fake: ReturnType<typeof installFakeScroll>;
beforeEach(() => {
  fake = installFakeScroll();
});
afterEach(() => fake.uninstall());

function setReducedMotion(reduce: boolean) {
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query: string) =>
      ({
        matches: reduce && query.includes("prefers-reduced-motion"),
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList,
  );
}

describe("MessageList arrivals", () => {
  it("animates only rows appended after the list was shown, not the initial or older rows", () => {
    const { rerender } = render(<MessageList {...base} messages={[msg("a"), msg("b")]} />);
    expect(rowOf("a")).not.toHaveClass("tx-chat-arrive");
    rerender(<MessageList {...base} messages={[msg("a"), msg("b"), msg("c")]} />);
    expect(rowOf("c")).toHaveClass("tx-chat-arrive");
    expect(rowOf("a")).not.toHaveClass("tx-chat-arrive");
    rerender(<MessageList {...base} messages={[msg("z"), msg("a"), msg("b"), msg("c")]} />);
    expect(rowOf("z")).not.toHaveClass("tx-chat-arrive");
  });

  it("does not animate under reduced motion", () => {
    setReducedMotion(true);
    const { rerender } = render(<MessageList {...base} messages={[msg("a")]} />);
    rerender(<MessageList {...base} messages={[msg("a"), msg("c")]} />);
    expect(rowOf("c")).not.toHaveClass("tx-chat-arrive");
  });
});

describe("MessageList follow and pill", () => {
  it("shows the pill with a count only after the reader scrolls up and a message arrives", async () => {
    const user = userEvent.setup();
    fake.layout.height = 1000;
    const { rerender } = render(<MessageList {...base} messages={[msg("a"), msg("b"), msg("c")]} />);
    expect(scrollBox().scrollTop).toBe(800);
    expect(screen.queryByRole("button", { name: /new message/ })).toBeNull();

    scrollBox().scrollTop = 300;
    fireEvent.scroll(scrollBox());
    expect(screen.queryByRole("button", { name: /new message/ })).toBeNull();

    fake.layout.height = 1200;
    rerender(<MessageList {...base} messages={[msg("a"), msg("b"), msg("c"), msg("d")]} />);
    expect(scrollBox().scrollTop).toBe(300);
    await user.click(screen.getByRole("button", { name: "1 new message" }));
    expect(scrollBox().scrollTop).toBe(1000);
    expect(screen.queryByRole("button", { name: /new message/ })).toBeNull();
  });

  it("keeps the reader in place when older messages are prepended", () => {
    fake.layout.height = 1000;
    const { rerender } = render(<MessageList {...base} messages={[msg("c"), msg("d")]} />);
    scrollBox().scrollTop = 300;
    fireEvent.scroll(scrollBox());

    fake.layout.height = 1200;
    rerender(<MessageList {...base} messages={[msg("a"), msg("b"), msg("c"), msg("d")]} />);
    expect(scrollBox().scrollTop).toBe(500);
  });
});

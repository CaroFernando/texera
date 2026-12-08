import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { MessageList, type MessageListProps } from "./MessageList";
import { ThreadView, type ThreadViewProps } from "./ThreadView";
import { FOCUS_FLASH_CLASS, FOCUS_FLASH_MS } from "./focus-message";
import { makeMessage } from "./test-helpers";

const operatorName = () => undefined;
const scrolled: Element[] = [];
const scrollIntoView = vi.fn(function (this: Element) {
  scrolled.push(this);
});

beforeEach(() => {
  vi.useFakeTimers();
  scrollIntoView.mockClear();
  scrolled.length = 0;
  Element.prototype.scrollIntoView = scrollIntoView;
});

afterEach(() => {
  vi.useRealTimers();
});

const MESSAGES = [
  makeMessage({ id: "m1", parts: [{ type: "text", text: "first" }] }),
  makeMessage({ id: "m2", parts: [{ type: "text", text: "second" }] }),
];

function list(overrides: Partial<MessageListProps>) {
  const props: MessageListProps = { messages: MESSAGES, meUid: 1, operatorName, onReact: vi.fn(), ...overrides };
  return render(<MessageList {...props} />);
}

describe("MessageList focusMessageId", () => {
  it("scrolls the message into view, flashes it for a while, then calls onFocusDone", () => {
    const onFocusDone = vi.fn();
    list({ focusMessageId: "m2", onFocusDone });
    const row = screen.getByText("second").closest("[data-message-id]") as HTMLElement;
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "center" });
    expect(scrolled[0]).toBe(row);
    expect(row).toHaveClass(...FOCUS_FLASH_CLASS.split(" "));
    expect(onFocusDone).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(FOCUS_FLASH_MS - 10);
    });
    expect(onFocusDone).not.toHaveBeenCalled();
    expect(row).toHaveClass("ring-2");

    act(() => {
      vi.advanceTimersByTime(20);
    });
    expect(onFocusDone).toHaveBeenCalledTimes(1);
    expect(row).not.toHaveClass("ring-2");
  });

  it("does nothing without a focus target", () => {
    const onFocusDone = vi.fn();
    list({ focusMessageId: null, onFocusDone });
    act(() => {
      vi.advanceTimersByTime(FOCUS_FLASH_MS * 2);
    });
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(onFocusDone).not.toHaveBeenCalled();
  });

  it("waits for the message to render, then scrolls once", () => {
    const onFocusDone = vi.fn();
    const { rerender } = list({ messages: [MESSAGES[0]], focusMessageId: "m2", onFocusDone });
    expect(scrollIntoView).not.toHaveBeenCalled();
    const props: MessageListProps = {
      messages: MESSAGES,
      meUid: 1,
      operatorName,
      onReact: vi.fn(),
      focusMessageId: "m2",
      onFocusDone,
    };
    rerender(<MessageList {...props} />);
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(FOCUS_FLASH_MS);
    });
    expect(onFocusDone).toHaveBeenCalledTimes(1);
  });
});

describe("ThreadView focusMessageId", () => {
  it("focuses a reply inside the thread", () => {
    const onFocusDone = vi.fn();
    const root = makeMessage({ id: "root", parts: [{ type: "text", text: "root post" }], replyCount: 1 });
    const replies = [makeMessage({ id: "r1", threadRootId: "root", parts: [{ type: "text", text: "a reply" }] })];
    const props: ThreadViewProps = {
      root,
      replies,
      meUid: 1,
      channelName: "general",
      operatorName,
      onReact: vi.fn(),
      onBack: vi.fn(),
      composer: null,
      typingNames: [],
      focusMessageId: "r1",
      onFocusDone,
    };
    render(<ThreadView {...props} />);
    const row = screen.getByText("a reply").closest("[data-message-id]") as HTMLElement;
    expect(scrolled[0]).toBe(row);
    expect(row).toHaveClass("ring-2");
    act(() => {
      vi.advanceTimersByTime(FOCUS_FLASH_MS);
    });
    expect(onFocusDone).toHaveBeenCalledTimes(1);
  });
});

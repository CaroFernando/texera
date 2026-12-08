import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef } from "react";
import { useStickToBottom } from "./use-stick-to-bottom";
import { installFakeScroll } from "./fake-scroll";

let fake: ReturnType<typeof installFakeScroll>;
beforeEach(() => {
  fake = installFakeScroll();
});
afterEach(() => fake.uninstall());

const grow = (height: number) => fake.announceGrowth(height);
/** The user scrolls to `top` (a scroll event, not a programmatic write). */
const userScrollTo = (el: HTMLElement, top: number) => {
  el.scrollTop = top;
  fireEvent.scroll(el);
};

function Harness({ ids, firstKey, disengageKey }: { ids: string[]; firstKey?: string; disengageKey?: unknown }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const { following, jumpToBottom } = useStickToBottom(scrollRef, contentRef, { firstKey, disengageKey });
  return (
    <>
      <div ref={scrollRef} data-scroll="" data-testid="scroll">
        <div ref={contentRef}>
          {ids.map(id => (
            <div key={id} data-message-id={id}>
              {id}
            </div>
          ))}
        </div>
      </div>
      <span data-testid="state">{following ? "following" : "detached"}</span>
      <button type="button" onClick={jumpToBottom}>
        jump
      </button>
    </>
  );
}

const scrollEl = () => screen.getByTestId("scroll");

describe("useStickToBottom", () => {
  it("jumps to the bottom on first open", () => {
    fake.layout.height = 1000;
    render(<Harness ids={["m1", "m2"]} />);
    expect(scrollEl().scrollTop).toBe(800);
    expect(screen.getByTestId("state")).toHaveTextContent("following");
  });

  it("follows content growth while at the bottom", () => {
    fake.layout.height = 1000;
    render(<Harness ids={["m1"]} />);
    grow(1200);
    expect(scrollEl().scrollTop).toBe(1000);
    grow(1500);
    expect(scrollEl().scrollTop).toBe(1300);
    expect(screen.getByTestId("state")).toHaveTextContent("following");
  });

  it("stops following when the user scrolls up, and growth leaves the position alone", () => {
    fake.layout.height = 1000;
    render(<Harness ids={["m1"]} />);
    userScrollTo(scrollEl(), 500);
    expect(screen.getByTestId("state")).toHaveTextContent("detached");
    grow(1200);
    expect(scrollEl().scrollTop).toBe(500);
  });

  it("resumes following when the user scrolls back to the bottom", () => {
    fake.layout.height = 1000;
    render(<Harness ids={["m1"]} />);
    userScrollTo(scrollEl(), 500);
    grow(1200);
    userScrollTo(scrollEl(), 1000);
    expect(screen.getByTestId("state")).toHaveTextContent("following");
    grow(1400);
    expect(scrollEl().scrollTop).toBe(1200);
  });

  it("unfollows on a small upward scroll and does not snap back while content grows", () => {
    fake.layout.height = 1000;
    render(<Harness ids={["m1"]} />);
    userScrollTo(scrollEl(), 790);
    expect(screen.getByTestId("state")).toHaveTextContent("detached");
    grow(1200);
    expect(scrollEl().scrollTop).toBe(790);
  });

  it("does not snap back when growth arrives before the reader's scroll event", () => {
    fake.layout.height = 1000;
    render(<Harness ids={["m1"]} />);
    // The reader scrolls up, and the resize lands before the scroll event is dispatched.
    scrollEl().scrollTop = 770;
    grow(1200);
    expect(screen.getByTestId("state")).toHaveTextContent("detached");
    expect(scrollEl().scrollTop).toBe(770);
  });

  it("resumes following only within a few px of the bottom", () => {
    fake.layout.height = 1000;
    render(<Harness ids={["m1"]} />);
    userScrollTo(scrollEl(), 790);
    userScrollTo(scrollEl(), 795);
    expect(screen.getByTestId("state")).toHaveTextContent("detached");
    userScrollTo(scrollEl(), 797);
    expect(screen.getByTestId("state")).toHaveTextContent("following");
  });

  it("keeps the exact prepend delta when following a short list", () => {
    fake.layout.height = 1000;
    const { rerender } = render(<Harness ids={["m3", "m4"]} firstKey="m3" />);
    expect(scrollEl().scrollTop).toBe(800);
    fake.layout.height = 1050;
    rerender(<Harness ids={["m1", "m2", "m3", "m4"]} firstKey="m1" />);
    expect(scrollEl().scrollTop).toBe(850);
    expect(screen.getByTestId("state")).toHaveTextContent("detached");
  });

  it("keeps the reading position when older items are prepended", () => {
    fake.layout.height = 1000;
    const { rerender } = render(<Harness ids={["m3", "m4"]} firstKey="m3" />);
    userScrollTo(scrollEl(), 300);
    expect(screen.getByTestId("state")).toHaveTextContent("detached");

    fake.layout.height = 1200;
    rerender(<Harness ids={["m1", "m2", "m3", "m4"]} firstKey="m1" />);
    expect(scrollEl().scrollTop).toBe(500);
  });

  it("does not move when the first item changes but the previous one is gone", () => {
    fake.layout.height = 1000;
    const { rerender } = render(<Harness ids={["m3", "m4"]} firstKey="m3" />);
    userScrollTo(scrollEl(), 300);
    fake.layout.height = 600;
    rerender(<Harness ids={["x1"]} firstKey="x1" />);
    expect(scrollEl().scrollTop).toBe(300);
  });

  it("stops following when a focus scroll starts, and does not resume on its own", () => {
    fake.layout.height = 1000;
    const { rerender } = render(<Harness ids={["m1"]} disengageKey={undefined} />);
    rerender(<Harness ids={["m1"]} disengageKey="m1" />);
    expect(screen.getByTestId("state")).toHaveTextContent("detached");
    grow(1200);
    expect(scrollEl().scrollTop).toBe(800);
  });

  it("jump to bottom resumes following", async () => {
    const user = userEvent.setup();
    fake.layout.height = 1000;
    render(<Harness ids={["m1"]} />);
    userScrollTo(scrollEl(), 300);
    expect(screen.getByTestId("state")).toHaveTextContent("detached");
    await user.click(screen.getByRole("button", { name: "jump" }));
    expect(screen.getByTestId("state")).toHaveTextContent("following");
    expect(scrollEl().scrollTop).toBe(800);
  });
});

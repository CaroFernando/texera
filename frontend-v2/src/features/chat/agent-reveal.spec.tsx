import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";
import type { Part } from "@texera-v2/protocol";
import { AgentText } from "./AgentText";

// requestAnimationFrame is driven by hand: each flush() runs the frames queued so far.
let frames: Array<() => void> = [];
const flush = () =>
  act(() => {
    const run = frames;
    frames = [];
    run.forEach(cb => cb());
  });

const handlers = { operatorName: () => undefined };
const FULL = "Hello world, this is a longer streamed reply";
const text = (t: string): Part[] => [{ type: "text", text: t }];
const shown = (container: HTMLElement) => container.querySelector(".agent-text")?.textContent ?? "";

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

beforeEach(() => {
  frames = [];
  setReducedMotion(false);
  vi.stubGlobal("requestAnimationFrame", (cb: () => void) => {
    frames.push(cb);
    return frames.length;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {});
});

afterEach(() => {
  frames = [];
});

describe("AgentText reveal", () => {
  it("reveals streamed text progressively while the reply is streaming", () => {
    const { container, rerender } = render(<AgentText {...handlers} parts={text("Hello")} reveal />);
    expect(shown(container)).toBe("Hello");

    rerender(<AgentText {...handlers} parts={text(FULL)} reveal />);
    expect(shown(container)).toBe("Hello");
    expect(frames).toHaveLength(1);

    flush();
    expect(shown(container)).toBe("Hello world,");
    expect(shown(container)).not.toContain("longer");

    for (let i = 0; i < 20 && frames.length; i++) flush();
    expect(shown(container)).toBe(FULL);
    expect(frames).toHaveLength(0);
  });

  it("renders finished text in full at once", () => {
    const { container, rerender } = render(<AgentText {...handlers} parts={text("Hello")} />);
    rerender(<AgentText {...handlers} parts={text(FULL)} />);
    expect(shown(container)).toBe(FULL);
    expect(frames).toHaveLength(0);
  });

  it("renders the rest at once when the reply stops streaming", () => {
    const { container, rerender } = render(<AgentText {...handlers} parts={text("Hello")} reveal />);
    rerender(<AgentText {...handlers} parts={text(FULL)} reveal />);
    expect(shown(container)).toBe("Hello");
    rerender(<AgentText {...handlers} parts={text(FULL)} />);
    expect(shown(container)).toBe(FULL);
  });

  it("shows everything at once under reduced motion", () => {
    setReducedMotion(true);
    const { container, rerender } = render(<AgentText {...handlers} parts={text("Hello")} reveal />);
    rerender(<AgentText {...handlers} parts={text(FULL)} reveal />);
    expect(shown(container)).toBe(FULL);
    expect(frames).toHaveLength(0);
  });
});

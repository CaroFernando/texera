import { act } from "@testing-library/react";
import { vi } from "vitest";

/*
 * jsdom has no layout. The scroll box (aria-label "Messages", or data-scroll) and its descendants get a fake layout:
 * `layout.height` is the content height, the viewport is 200px, and scrollTop clamps like a browser's.
 * ResizeObserver callbacks are captured, so `announceGrowth()` plays a resize. Call `uninstall()` after each test.
 */
export const VIEWPORT = 200;

export function installFakeScroll() {
  const layout = { height: 0 };
  const tops = new WeakMap<Element, number>();
  const resizeCallbacks: Array<() => void> = [];
  const names = ["scrollHeight", "clientHeight", "scrollTop"] as const;
  const original = Object.fromEntries(names.map(n => [n, Object.getOwnPropertyDescriptor(Element.prototype, n)]));
  // The scroll box and everything inside it report the full layout height (content measured by scrollHeight
  // is the same as the box in these tests, which is what the hook's prepend delta needs).
  const isScrollBox = (el: Element) => el.closest('[aria-label="Messages"], [data-scroll]') !== null;

  Object.defineProperty(Element.prototype, "scrollHeight", {
    configurable: true,
    get() {
      return isScrollBox(this) ? layout.height : 0;
    },
  });
  Object.defineProperty(Element.prototype, "clientHeight", {
    configurable: true,
    get() {
      return isScrollBox(this) ? VIEWPORT : 0;
    },
  });
  Object.defineProperty(Element.prototype, "scrollTop", {
    configurable: true,
    get() {
      return tops.get(this) ?? 0;
    },
    set(value: number) {
      const max = Math.max(0, layout.height - VIEWPORT);
      tops.set(this, Math.max(0, Math.min(value, max)));
    },
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(cb: () => void) {
        resizeCallbacks.push(cb);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );

  return {
    layout,
    /** The content grew (or shrank) to `height`; ResizeObserver callbacks run. */
    announceGrowth(height: number) {
      layout.height = height;
      act(() => resizeCallbacks.forEach(cb => cb()));
    },
    uninstall() {
      for (const n of names) {
        const descriptor = original[n];
        if (descriptor) Object.defineProperty(Element.prototype, n, descriptor);
        else delete (Element.prototype as unknown as Record<string, unknown>)[n];
      }
    },
  };
}

/** The user scrolls to `top`: a scroll event, not a programmatic write. */
export function userScrollTo(el: HTMLElement, top: number, fire: (el: HTMLElement) => void) {
  el.scrollTop = top;
  fire(el);
}

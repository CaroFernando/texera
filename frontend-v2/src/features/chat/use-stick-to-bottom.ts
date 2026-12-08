import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { prefersReducedMotion } from "@/lib/motion";

/** Pixels from the bottom within which a reader who scrolled up counts as back at the bottom. */
export const RESUME_PX = 4;
/** An upward move of more than this (px) is the reader's scroll, not a browser clamp or anchoring. */
const USER_UP_PX = 1;

export interface StickToBottomOptions {
  /** When this turns truthy (e.g. a message id being scrolled to), following stops until the user is back at the bottom. */
  disengageKey?: unknown;
  /** Id of the first rendered item. When it changes and the previous first item is still rendered, older items were prepended ("load older"): the reader keeps the rows in view by the exact height the prepend added. */
  firstKey?: string;
}

export interface StickToBottom {
  /** True while the view stays pinned to the bottom as content grows. */
  following: boolean;
  /** Scrolls to the bottom (smooth unless reduced motion) and resumes following. */
  jumpToBottom: () => void;
}

function contentHeightOf(content: HTMLElement | null, scrollBox: HTMLElement | null): number {
  return (content ?? scrollBox)?.scrollHeight ?? 0;
}

function scrollToBottom(el: HTMLElement, smooth: boolean) {
  const top = el.scrollHeight;
  if (smooth && typeof el.scrollTo === "function") el.scrollTo({ top, behavior: "smooth" });
  else el.scrollTop = top;
}

/**
 * Keeps a scroll container pinned to its bottom while its content grows, until the user scrolls up.
 *
 * Following is driven by size, not by ids: any growth of `contentRef` (new rows, streamed text, cards, images
 * loading) is followed while following is on. Any upward move of the reader turns following off, even a small one,
 * and growth never snaps it back. Following resumes only within RESUME_PX of the bottom (or via jumpToBottom).
 * Programmatic scrolls move down or are at the bottom, so they never unfollow.
 *
 * `contentRef` should wrap only the rows (not controls above them), so its height change is exactly the height a
 * prepend added. The scroll container must not use CSS overflow-anchor (set `[overflow-anchor:none]`), because the
 * hook keeps the position itself when older items are prepended.
 */
export function useStickToBottom(
  scrollRef: RefObject<HTMLElement | null>,
  contentRef: RefObject<HTMLElement | null>,
  options: StickToBottomOptions = {},
): StickToBottom {
  const { disengageKey, firstKey } = options;
  const [following, setFollowing] = useState(true);
  const followingRef = useRef(true);
  const prevTop = useRef(0);
  const prevFirstKey = useRef<string | undefined>(undefined);
  const lastContentHeight = useRef(0);

  const setStuck = useCallback((value: boolean) => {
    followingRef.current = value;
    setFollowing(value);
  }, []);

  // First open: jump to the bottom at once, then keep following growth.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    scrollToBottom(el, false);
    prevTop.current = el.scrollTop;
    lastContentHeight.current = contentHeightOf(contentRef.current, el);

    // Reads the reader's position and updates following. A move up that is not a clamp unfollows, even when
    // small; being within RESUME_PX of the bottom follows again.
    const sync = () => {
      const top = el.scrollTop;
      const distance = el.scrollHeight - top - el.clientHeight;
      if (top < prevTop.current - 0.5 && distance > USER_UP_PX) {
        if (followingRef.current) setStuck(false);
      } else if (distance <= RESUME_PX && !followingRef.current) {
        setStuck(true);
      }
      prevTop.current = top;
    };

    const onScroll = () => sync();

    const onGrow = () => {
      // Check for a reader scroll whose scroll event has not fired yet, before re-pinning.
      sync();
      if (followingRef.current) scrollToBottom(el, false);
      prevTop.current = el.scrollTop;
      lastContentHeight.current = contentHeightOf(contentRef.current, el);
    };

    el.addEventListener("scroll", onScroll, { passive: true });
    const observers: Array<{ disconnect: () => void }> = [];
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(onGrow);
      ro.observe(el);
      if (contentRef.current) ro.observe(contentRef.current);
      observers.push(ro);
    }
    if (contentRef.current && typeof MutationObserver !== "undefined") {
      const mo = new MutationObserver(onGrow);
      mo.observe(contentRef.current, { childList: true, subtree: true, characterData: true });
      observers.push(mo);
    }
    return () => {
      el.removeEventListener("scroll", onScroll);
      observers.forEach(o => o.disconnect());
    };
  }, [scrollRef, contentRef, setStuck]);

  useLayoutEffect(() => {
    if (disengageKey && followingRef.current) setStuck(false);
  }, [disengageKey, setStuck]);

  // Load older: the content height before this commit is the last one recorded (by a commit or a resize), so the
  // difference is exactly what the prepend added. The reader stops following and keeps the same rows in view.
  useLayoutEffect(() => {
    const prev = prevFirstKey.current;
    prevFirstKey.current = firstKey;
    const el = scrollRef.current;
    if (!el || prev === undefined || firstKey === undefined || prev === firstKey) return;
    const stillRendered = Array.from(el.querySelectorAll<HTMLElement>("[data-message-id]")).some(
      node => node.dataset.messageId === prev,
    );
    if (!stillRendered) return;
    const delta = contentHeightOf(contentRef.current, el) - lastContentHeight.current;
    if (followingRef.current) setStuck(false);
    el.scrollTop += delta;
    prevTop.current = el.scrollTop;
  }, [firstKey, scrollRef, contentRef, setStuck]);

  // Record the content height after every commit, so the next prepend is measured against it.
  useLayoutEffect(() => {
    lastContentHeight.current = contentHeightOf(contentRef.current, scrollRef.current);
  });

  const jumpToBottom = useCallback(() => {
    const el = scrollRef.current;
    setStuck(true);
    if (el) scrollToBottom(el, !prefersReducedMotion());
  }, [scrollRef, setStuck]);

  return { following, jumpToBottom };
}

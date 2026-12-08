import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

/** How long a scrolled-to message stays highlighted. */
export const FOCUS_FLASH_MS = 1500;
/** Classes that highlight a focused message (applied to its `data-message-id` row). */
export const FOCUS_FLASH_CLASS = "bg-agent-soft ring-2 ring-agent/50 ring-inset";

/**
 * Scrolls the message with `focusMessageId` into view (centered) inside `containerRef`, highlights it for
 * FOCUS_FLASH_MS, then calls `onFocusDone`. Waits until the message is rendered (`revision` changes, e.g. the
 * messages list). Returns the id that is currently flashing, if any.
 */
export function useFocusFlash(
  containerRef: RefObject<HTMLElement | null>,
  focusMessageId: string | null | undefined,
  onFocusDone: (() => void) | undefined,
  revision: unknown,
): string | null {
  const [flashId, setFlashId] = useState<string | null>(null);
  const handled = useRef<string | null>(null);
  const doneRef = useRef(onFocusDone);
  useLayoutEffect(() => {
    doneRef.current = onFocusDone;
  });

  useEffect(() => {
    if (!focusMessageId) {
      handled.current = null;
      return;
    }
    if (handled.current === focusMessageId) return;
    const el = containerRef.current;
    if (!el) return;
    const target = Array.from(el.querySelectorAll<HTMLElement>("[data-message-id]")).find(
      node => node.dataset.messageId === focusMessageId,
    );
    if (!target) return;
    handled.current = focusMessageId;
    target.scrollIntoView({ block: "center" });
    setFlashId(focusMessageId);
  }, [containerRef, focusMessageId, revision]);

  useEffect(() => {
    if (flashId === null) return;
    const timer = setTimeout(() => {
      setFlashId(null);
      doneRef.current?.();
    }, FOCUS_FLASH_MS);
    return () => clearTimeout(timer);
  }, [flashId]);

  return flashId;
}

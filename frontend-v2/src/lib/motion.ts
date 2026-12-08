/** True when the person asked the system for less motion (`prefers-reduced-motion: reduce`). Safe without a window. */
export function prefersReducedMotion(): boolean {
  try {
    return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
  } catch {
    return false;
  }
}

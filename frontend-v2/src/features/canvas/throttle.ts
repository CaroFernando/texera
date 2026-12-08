/**
 * Leading + trailing throttle: the first call runs at once, calls inside the window collapse into
 * one trailing call with the latest arguments. Returns a cancel function alongside the throttled fn.
 */
export function throttle<A extends unknown[]>(fn: (...args: A) => void, waitMs: number) {
  let last = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: A | undefined;
  const throttled = (...args: A) => {
    const now = Date.now();
    const remaining = waitMs - (now - last);
    if (remaining <= 0) {
      last = now;
      fn(...args);
      return;
    }
    pending = args;
    if (timer === undefined) {
      timer = setTimeout(() => {
        timer = undefined;
        last = Date.now();
        const args2 = pending;
        pending = undefined;
        if (args2) fn(...args2);
      }, remaining);
    }
  };
  const cancel = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    pending = undefined;
  };
  return { call: throttled, cancel };
}

import { useEffect, useState } from "react";
import { FOLLOW_UP_REFRESH_MS } from "./followup-format";

/** Current time in ms, refreshed every 30 s while `active` (a pending follow-up is counting down). */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), FOLLOW_UP_REFRESH_MS);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

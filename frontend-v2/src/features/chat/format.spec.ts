import { describe, expect, it } from "vitest";
import { dayLabel, formatTime, groupMessages } from "./format";
import { localIso, makeMessage } from "./test-helpers";

describe("formatTime", () => {
  it("formats local time as HH:mm", () => {
    expect(formatTime(localIso(2026, 12, 7, 9, 5))).toBe("09:05");
    expect(formatTime(localIso(2026, 12, 7, 17, 30))).toBe("17:30");
  });
});

describe("dayLabel", () => {
  const now = new Date(2026, 11, 7, 15, 0);

  it("says Today for the same local day", () => {
    expect(dayLabel(localIso(2026, 12, 7, 0, 1), now)).toBe("Today");
  });

  it("says Yesterday for the previous day", () => {
    expect(dayLabel(localIso(2026, 12, 6, 23, 59), now)).toBe("Yesterday");
  });

  it("shows a short date for older days in the current year", () => {
    const label = dayLabel(localIso(2026, 12, 1, 10, 0), now);
    expect(label).toMatch(/Dec/);
    expect(label).not.toContain("2026");
  });

  it("includes the year for days in another year", () => {
    expect(dayLabel(localIso(2025, 3, 4, 10, 0), now)).toContain("2025");
  });
});

describe("groupMessages", () => {
  it("compacts consecutive messages from the same author within 5 minutes", () => {
    const a = makeMessage({ id: "a", createdAt: localIso(2026, 12, 7, 9, 0) });
    const b = makeMessage({ id: "b", createdAt: localIso(2026, 12, 7, 9, 4) });
    const out = groupMessages([a, b]);
    expect(out.map(g => g.compact)).toEqual([false, true]);
  });

  it("does not compact after the 5 minute window", () => {
    const a = makeMessage({ id: "a", createdAt: localIso(2026, 12, 7, 9, 0) });
    const b = makeMessage({ id: "b", createdAt: localIso(2026, 12, 7, 9, 6) });
    expect(groupMessages([a, b]).map(g => g.compact)).toEqual([false, false]);
  });

  it("does not compact when the author changes", () => {
    const a = makeMessage({ id: "a", author: { kind: "user", uid: 2, name: "Ben Lee" } });
    const b = makeMessage({ id: "b", author: { kind: "user", uid: 1, name: "Ana Ruiz" } });
    expect(groupMessages([a, b]).map(g => g.compact)).toEqual([false, false]);
  });

  it("never compacts system messages or anchored comment threads", () => {
    const sys = makeMessage({ id: "s", author: { kind: "system" } });
    const sys2 = makeMessage({ id: "s2", author: { kind: "system" } });
    expect(groupMessages([sys, sys2]).map(g => g.compact)).toEqual([false, false]);

    const anchored = makeMessage({ id: "c", anchor: { operatorId: "op-1", label: "Filter" } });
    const anchored2 = makeMessage({ id: "c2", anchor: { operatorId: "op-1", label: "Filter" } });
    expect(groupMessages([anchored, anchored2]).map(g => g.compact)).toEqual([false, false]);

    const plain = makeMessage({ id: "p", createdAt: localIso(2026, 12, 7, 9, 0) });
    const after = makeMessage({ id: "q", createdAt: localIso(2026, 12, 7, 9, 1) });
    expect(groupMessages([plain, after]).map(g => g.compact)).toEqual([false, true]);
  });

  it("puts a day break on the first message of each local day, and never compacts across it", () => {
    const late = makeMessage({ id: "l", createdAt: localIso(2026, 12, 6, 23, 58) });
    const early = makeMessage({ id: "e", createdAt: localIso(2026, 12, 7, 0, 1) });
    const same = makeMessage({ id: "s", createdAt: localIso(2026, 12, 7, 0, 3) });
    const out = groupMessages([late, early, same]);
    expect(out[0]?.dayBreak).toBeDefined();
    expect(out[1]?.dayBreak).toBeDefined();
    expect(out[2]?.dayBreak).toBeUndefined();
    expect(out[1]?.compact).toBe(false);
    expect(out[2]?.compact).toBe(true);
  });

  it("returns an empty list for no messages", () => {
    expect(groupMessages([])).toEqual([]);
  });

  it("never compacts agent replies, so each turn keeps its header and step log", () => {
    const a = makeMessage({ id: "a", author: { kind: "agent", handle: "texera", name: "Texera" } });
    const b = makeMessage({ id: "b", author: { kind: "agent", handle: "texera", name: "Texera" } });
    expect(groupMessages([a, b]).map(g => g.compact)).toEqual([false, false]);
  });
});

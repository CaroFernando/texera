import { describe, expect, it } from "vitest";
import { edgeRowLabel, formatRowCount, runEdgeProps, runTone, statChip, toRunBadge, type RunStat } from "./run-stats";

const stat = (over: Partial<RunStat> = {}): RunStat => ({
  state: "COMPLETED",
  rowsIn: 1204,
  rowsOut: 87,
  error: null,
  source: "you",
  ...over,
});

describe("runTone", () => {
  it("maps Texera states to tones", () => {
    expect(runTone(stat({ state: "RUNNING" }))).toBe("running");
    expect(runTone(stat({ state: "completed" }))).toBe("completed");
    expect(runTone(stat({ state: "PAUSED" }))).toBe("paused");
    expect(runTone(stat({ state: "FAILED" }))).toBe("error");
    expect(runTone(stat({ state: "UNINITIALIZED" }))).toBe("idle");
  });

  it("an error message wins over the state", () => {
    expect(runTone(stat({ state: "COMPLETED", error: "boom" }))).toBe("error");
  });
});

describe("formatRowCount", () => {
  it("groups exact counts below 10,000", () => {
    expect(formatRowCount(0)).toBe("0");
    expect(formatRowCount(87)).toBe("87");
    expect(formatRowCount(1204)).toBe("1,204");
    expect(formatRowCount(9999)).toBe("9,999");
  });

  it("compacts larger counts", () => {
    expect(formatRowCount(12_345)).toBe("12.3k");
    expect(formatRowCount(10_000)).toBe("10k");
    expect(formatRowCount(3_400_000)).toBe("3.4M");
    expect(formatRowCount(2_000_000_000)).toBe("2B");
  });

  it("treats bad numbers as zero", () => {
    expect(formatRowCount(Number.NaN)).toBe("0");
    expect(formatRowCount(-5)).toBe("0");
  });
});

describe("statChip and toRunBadge", () => {
  it("formats rows in and out", () => {
    expect(statChip(stat())).toBe("1,204 → 87 rows");
  });

  it("carries the error and source into the badge", () => {
    const badge = toRunBadge(stat({ state: "FAILED", error: "divide by zero", source: "agent" }));
    expect(badge).toEqual({
      tone: "error",
      chip: "1,204 → 87 rows",
      state: "FAILED",
      error: "divide by zero",
      source: "agent",
    });
  });
});

describe("edgeRowLabel", () => {
  it("shows the upstream rows out once running or completed", () => {
    expect(edgeRowLabel(stat({ rowsOut: 87 }))).toBe("87 rows");
    expect(edgeRowLabel(stat({ state: "RUNNING", rowsOut: 12_000 }))).toBe("12k rows");
  });

  it("shows nothing before a run or for failed and paused upstream operators", () => {
    expect(edgeRowLabel(undefined)).toBeUndefined();
    expect(edgeRowLabel(stat({ state: "UNINITIALIZED" }))).toBeUndefined();
    expect(edgeRowLabel(stat({ state: "FAILED" }))).toBeUndefined();
    expect(edgeRowLabel(stat({ state: "PAUSED" }))).toBeUndefined();
  });
});

describe("runEdgeProps", () => {
  it("labels the link with the upstream rows out and animates while in flight", () => {
    const props = runEdgeProps(stat({ rowsOut: 87 }), true);
    expect(props.label).toBe("87 rows");
    expect(props.animated).toBe(true);
    expect(props.labelBgBorderRadius).toBe(4);
  });

  it("has no label and no animation without stats", () => {
    expect(runEdgeProps(undefined, false)).toEqual({ animated: false });
  });
});

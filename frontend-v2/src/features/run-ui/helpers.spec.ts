import { describe, expect, it } from "vitest";
import { formatElapsed, stringifyCell, truncate, columnsOf } from "./format";
import { pageCount, rowRange, rowRangeLabel } from "./pagination";
import { visualizationHtml, withCsp, VISUALIZATION_CSP } from "./html-output";

describe("formatElapsed", () => {
  it("formats mm:ss and h:mm:ss", () => {
    expect(formatElapsed(0)).toBe("00:00");
    expect(formatElapsed(65_900)).toBe("01:05");
    expect(formatElapsed(3_661_000)).toBe("1:01:01");
    expect(formatElapsed(-5)).toBe("00:00");
  });
});

describe("stringifyCell and truncate", () => {
  it("stringifies values", () => {
    expect(stringifyCell("a")).toBe("a");
    expect(stringifyCell(null)).toBe("null");
    expect(stringifyCell(undefined)).toBe("null");
    expect(stringifyCell(3)).toBe("3");
    expect(stringifyCell(false)).toBe("false");
    expect(stringifyCell({ a: [1] })).toBe('{"a":[1]}');
  });

  it("truncates long text with an ellipsis", () => {
    expect(truncate("short", 10)).toBe("short");
    expect(truncate("abcdefghij", 5)).toBe("abcd…");
  });
});

describe("columnsOf", () => {
  it("uses the schema when given, otherwise the row keys", () => {
    expect(columnsOf([{ attributeName: "b" }, { attributeName: "a" }], [{ a: 1 }])).toEqual(["b", "a"]);
    expect(columnsOf([], [{ x: 1 }, { y: 2 }])).toEqual(["x", "y"]);
    expect(columnsOf(undefined, [])).toEqual([]);
  });
});

describe("pagination", () => {
  it("counts pages, with at least one", () => {
    expect(pageCount(0, 20)).toBe(1);
    expect(pageCount(20, 20)).toBe(1);
    expect(pageCount(21, 20)).toBe(2);
    expect(pageCount(1204, 20)).toBe(61);
  });

  it("gives 1-based inclusive row ranges", () => {
    expect(rowRange(1, 20, 1204)).toEqual({ from: 1, to: 20 });
    expect(rowRange(2, 20, 1204)).toEqual({ from: 21, to: 40 });
    expect(rowRange(61, 20, 1204)).toEqual({ from: 1201, to: 1204 });
    expect(rowRange(1, 20, 0)).toEqual({ from: 0, to: 0 });
  });

  it("labels the range", () => {
    expect(rowRangeLabel(2, 20, 1204)).toBe("Rows 21–40 of 1,204");
    expect(rowRangeLabel(1, 20, 0)).toBe("No rows");
  });
});

describe("visualizationHtml", () => {
  it("prefers the html-content field of the first row", () => {
    expect(visualizationHtml([{ "html-content": "<p>a</p>", other: "<b>x</b>" }])).toBe("<p>a</p>");
  });

  it("falls back to the first string value starting with <", () => {
    expect(visualizationHtml([{ n: 1, label: "plain", markup: "<svg></svg>" }])).toBe("<svg></svg>");
  });

  it("returns null when there is no HTML", () => {
    expect(visualizationHtml([{ n: 1, label: "plain" }])).toBeNull();
    expect(visualizationHtml([])).toBeNull();
  });
});

describe("withCsp", () => {
  it("inserts the CSP right after the head tag", () => {
    const out = withCsp("<!doctype html><html><head><title>x</title></head><body>hi</body></html>");
    expect(out.indexOf("<head>")).toBeLessThan(out.indexOf("Content-Security-Policy"));
    expect(out.indexOf("Content-Security-Policy")).toBeLessThan(out.indexOf("<title>"));
    expect(out).toContain(`content="${VISUALIZATION_CSP}"`);
  });

  it("handles a head tag with attributes", () => {
    expect(withCsp('<HEAD lang="en"><p>x</p>')).toMatch(/^<HEAD lang="en"><meta http-equiv/);
  });

  it("prepends the CSP when there is no head", () => {
    expect(withCsp("<p>chart</p>").startsWith('<meta http-equiv="Content-Security-Policy"')).toBe(true);
    expect(withCsp("<p>chart</p>")).toContain("<p>chart</p>");
  });

  it("keeps connect-src at none", () => {
    expect(VISUALIZATION_CSP).toContain("connect-src 'none'");
  });
});

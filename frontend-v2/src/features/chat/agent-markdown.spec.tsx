import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Part } from "@texera-v2/protocol";
import { AgentText } from "./AgentText";
import { parseBlocks, safeHref } from "./markdown-model";

const handlers = { operatorName: (id: string) => (id === "op-1" ? "Filter" : undefined) };

describe("parseBlocks", () => {
  it("splits paragraphs, lists, headings and fenced code", () => {
    const blocks = parseBlocks("Hello\nthere\n\n- a\n- b\n\n1. one\n2. two\n\n# Title\n\n```\nx = 1\n```");
    expect(blocks).toEqual([
      { kind: "paragraph", lines: ["Hello", "there"] },
      { kind: "ul", items: ["a", "b"] },
      { kind: "ol", items: ["one", "two"] },
      { kind: "heading", text: "Title" },
      { kind: "code", code: "x = 1" },
    ]);
  });

  it("does not loop forever on a paragraph right after a list", () => {
    expect(parseBlocks("- a\nafter the list")).toEqual([
      { kind: "ul", items: ["a"] },
      { kind: "paragraph", lines: ["after the list"] },
    ]);
  });

  it("keeps an unterminated fence as code", () => {
    expect(parseBlocks("```\nrest")).toEqual([{ kind: "code", code: "rest" }]);
  });
});

describe("safeHref", () => {
  it("allows http, https and mailto only", () => {
    expect(safeHref("https://example.com/a")).toBe("https://example.com/a");
    expect(safeHref("http://example.com")).toBe("http://example.com/");
    expect(safeHref("mailto:a@b.co")).toBe("mailto:a@b.co");
    expect(safeHref("javascript:alert(1)")).toBeNull();
    expect(safeHref("data:text/html,%3Cb%3Ehi")).toBeNull();
    expect(safeHref("/relative")).toBeNull();
  });
});

describe("AgentText", () => {
  const text = (value: string): Part[] => [{ type: "text", text: value }];

  it("renders bold, italic and inline code as elements", () => {
    const { container } = render(<AgentText parts={text("A **bold** and *ital* and `x+1`")} {...handlers} />);
    expect(container.querySelector("strong")).toHaveTextContent("bold");
    expect(container.querySelector("em")).toHaveTextContent("ital");
    expect(container.querySelector("code")).toHaveTextContent("x+1");
  });

  it("renders bullet and numbered lists", () => {
    const { container } = render(<AgentText parts={text("- first\n- second\n\n1. one")} {...handlers} />);
    expect(container.querySelectorAll("ul > li")).toHaveLength(2);
    expect(container.querySelectorAll("ol > li")).toHaveLength(1);
  });

  it("renders fenced code blocks without interpreting their contents", () => {
    const { container } = render(<AgentText parts={text("```\n<b>not bold</b>\n```")} {...handlers} />);
    expect(container.querySelector("pre code")).toHaveTextContent("<b>not bold</b>");
    expect(container.querySelector("b")).toBeNull();
  });

  it("does not inject raw HTML from the text", () => {
    const { container } = render(<AgentText parts={text("<img src=x onerror=alert(1)> hi")} {...handlers} />);
    expect(container.querySelector("img")).toBeNull();
    expect(container).toHaveTextContent("<img src=x onerror=alert(1)> hi");
  });

  it("opens http links in a new tab with noopener", () => {
    render(<AgentText parts={text("see [the docs](https://example.com/docs)")} {...handlers} />);
    const link = screen.getByRole("link", { name: "the docs" });
    expect(link).toHaveAttribute("href", "https://example.com/docs");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("renders javascript: links as plain text", () => {
    const { container } = render(<AgentText parts={text("[click](javascript:alert(1))")} {...handlers} />);
    expect(container.querySelector("a")).toBeNull();
    expect(container).toHaveTextContent("click");
  });

  it("renders [x](javascript:alert(1)) as plain text with no anchor", () => {
    const { container } = render(<AgentText parts={text("[x](javascript:alert(1))")} {...handlers} />);
    expect(container.querySelector("a")).toBeNull();
    expect(container).toHaveTextContent("x");
    expect(container.innerHTML).not.toContain("javascript:");
  });

  it("renders [x](data:text/html,...) as plain text with no anchor", () => {
    const { container } = render(<AgentText parts={text("[x](data:text/html,%3Cb%3Ehi)")} {...handlers} />);
    expect(container.querySelector("a")).toBeNull();
    expect(container).toHaveTextContent("x");
    expect(container.innerHTML).not.toContain("data:text/html");
  });

  it("renders operator references and mentions inline between the markdown", async () => {
    const user = userEvent.setup();
    const onSelectOperator = vi.fn();
    const parts: Part[] = [
      { type: "text", text: "**Look** at " },
      { type: "operatorRef", operatorId: "op-1", label: "Old" },
      { type: "text", text: " and " },
      { type: "mention", target: { kind: "user", uid: 1, name: "Ana Ruiz" } },
    ];
    render(<AgentText parts={parts} {...handlers} onSelectOperator={onSelectOperator} />);
    expect(screen.getByText("Look").tagName).toBe("STRONG");
    await user.click(screen.getByRole("button", { name: "Filter" }));
    expect(onSelectOperator).toHaveBeenCalledWith("op-1");
    expect(screen.getByText("@Ana Ruiz")).toBeInTheDocument();
  });

  it("shows a caret only when asked", () => {
    const { container, rerender } = render(<AgentText parts={text("hi")} caret {...handlers} />);
    expect(container.querySelector(".animate-pulse")).not.toBeNull();
    rerender(<AgentText parts={text("hi")} {...handlers} />);
    expect(container.querySelector(".animate-pulse")).toBeNull();
  });
});

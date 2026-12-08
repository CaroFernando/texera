import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { sampleMetadata } from "../test-fixtures";
import { OPERATOR_DRAG_TYPE, OperatorCatalog } from "./OperatorCatalog";

function renderCatalog(props: Partial<Parameters<typeof OperatorCatalog>[0]> = {}) {
  const onAdd = vi.fn();
  render(<OperatorCatalog metadata={sampleMetadata()} onAdd={onAdd} {...props} />);
  return { onAdd };
}

const row = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}`) });

describe("OperatorCatalog", () => {
  it("renders group headings with nested paths and one row per operator", () => {
    renderCatalog();
    expect(screen.getByRole("button", { name: /^Data Input/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Data Cleaning › Join/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Visualization › Basic/ })).toBeInTheDocument();
    expect(row("CSV File Scan")).toHaveTextContent("Scan data from a CSV file");
    expect(row("Hash Join")).toBeInTheDocument();
  });

  it("filters rows as the user types and shows a message when nothing matches", async () => {
    renderCatalog();
    const user = userEvent.setup();
    const search = screen.getByRole("searchbox", { name: "Find an operator" });

    await user.type(search, "hash");
    expect(screen.queryByRole("button", { name: /^CSV File Scan/ })).not.toBeInTheDocument();
    expect(row("Hash Join")).toBeInTheDocument();

    await user.clear(search);
    await user.type(search, "nothing like this");
    expect(screen.getByText(/No operators match/)).toBeInTheDocument();
  });

  it("calls onAdd with the operator type when a row is clicked or activated with Enter", async () => {
    const { onAdd } = renderCatalog();
    const user = userEvent.setup();

    await user.click(row("CSV File Scan"));
    expect(onAdd).toHaveBeenLastCalledWith("CSVFileScan");

    row("Filter").focus();
    await user.keyboard("{Enter}");
    expect(onAdd).toHaveBeenLastCalledWith("Filter");
    expect(onAdd).toHaveBeenCalledTimes(2);
  });

  it("puts the operator type on the drag data and allows copy", () => {
    renderCatalog();
    const dataTransfer = { setData: vi.fn(), effectAllowed: "none" };

    fireEvent.dragStart(row("CSV File Scan"), { dataTransfer });

    expect(dataTransfer.setData).toHaveBeenCalledWith(OPERATOR_DRAG_TYPE, "CSVFileScan");
    expect(dataTransfer.effectAllowed).toBe("copy");
  });

  it("blocks click and drag when disabled", async () => {
    const { onAdd } = renderCatalog({ disabled: true });
    const user = userEvent.setup();
    const dataTransfer = { setData: vi.fn(), effectAllowed: "none" };

    await user.click(row("CSV File Scan"));
    const notPrevented = fireEvent.dragStart(row("CSV File Scan"), { dataTransfer });

    expect(onAdd).not.toHaveBeenCalled();
    expect(dataTransfer.setData).not.toHaveBeenCalled();
    expect(notPrevented).toBe(false); // drag was cancelled
    expect(row("CSV File Scan")).toHaveAttribute("aria-disabled", "true");
  });

  it("collapses and expands a group", async () => {
    renderCatalog();
    const user = userEvent.setup();
    const heading = screen.getByRole("button", { name: /^Data Input/ });

    await user.click(heading);
    expect(heading).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: /^CSV File Scan/ })).not.toBeInTheDocument();

    await user.click(heading);
    expect(row("CSV File Scan")).toBeInTheDocument();
  });

  it("shows the close button only when onClose is given", async () => {
    const onClose = vi.fn();
    renderCatalog({ onClose });
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Close operator catalog" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("lists operators inside their group section", () => {
    renderCatalog();
    const section = screen.getByRole("button", { name: /Visualization › Basic/ }).parentElement!;
    expect(within(section).getByRole("button", { name: /^Bar Chart/ })).toBeInTheDocument();
  });
});

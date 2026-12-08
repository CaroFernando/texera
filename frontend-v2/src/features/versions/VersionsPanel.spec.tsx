import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { VersionsPanel, type VersionsPanelProps, type VersionSummary } from "./VersionsPanel";

const now = Date.now();
const VERSIONS: VersionSummary[] = [
  { vId: 12, creationTime: now - 2 * 60_000 },
  { vId: 11, creationTime: now - 30 * 60_000 },
  { vId: 10, creationTime: now - 3 * 24 * 3600_000 },
];

function renderPanel(overrides: Partial<VersionsPanelProps> = {}) {
  const props: VersionsPanelProps = {
    versions: VERSIONS,
    loading: false,
    selectedVid: null,
    onSelect: vi.fn(),
    canRestore: true,
    onRestore: vi.fn(),
    onClone: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
  render(<VersionsPanel {...props} />);
  return props;
}

describe("VersionsPanel", () => {
  it("lists versions grouped by day with relative times", () => {
    renderPanel();
    const today = screen.getByRole("region", { name: "Today" });
    expect(within(today).getAllByRole("button")).toHaveLength(2);
    expect(within(today).getByText("2 min ago")).toBeInTheDocument();
    expect(screen.getAllByRole("region")).toHaveLength(2);
  });

  it("selects a version and shows the preview banner with restore and copy actions", async () => {
    const user = userEvent.setup();
    const props = renderPanel({ previewLabel: "Dec 7, 09:12" });
    await user.click(screen.getByRole("button", { name: /2 min ago/ }));
    expect(props.onSelect).toHaveBeenCalledWith(12);
  });

  it("shows the banner and actions for the selected version", () => {
    renderPanel({ selectedVid: 11, previewLabel: "the morning" });
    expect(screen.getByRole("status")).toHaveTextContent("Previewing version from the morning");
    expect(screen.getByRole("button", { name: /30 min ago/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Restore this version" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Copy to new workflow" })).toBeEnabled();
  });

  it("defaults the banner to the day and time of the selected version", () => {
    renderPanel({ selectedVid: 12 });
    expect(screen.getByRole("status")).toHaveTextContent(/Previewing version from Today \d{2}:\d{2}/);
  });

  it("confirms before restoring, and restores only on confirm", async () => {
    const user = userEvent.setup();
    const props = renderPanel({ selectedVid: 11 });
    await user.click(screen.getByRole("button", { name: "Restore this version" }));
    const dialog = screen.getByRole("dialog", { name: "Restore this version?" });
    expect(dialog).toHaveTextContent("Restore for everyone? Pending proposals become out of date.");
    expect(props.onRestore).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(props.onRestore).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Restore this version" }));
    await user.click(screen.getByRole("button", { name: "Restore" }));
    expect(props.onRestore).toHaveBeenCalledWith(11);
  });

  it("closes the confirmation on Escape", async () => {
    const user = userEvent.setup();
    const props = renderPanel({ selectedVid: 11 });
    await user.click(screen.getByRole("button", { name: "Restore this version" }));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(props.onRestore).not.toHaveBeenCalled();
  });

  it("copies the selected version to a new workflow", async () => {
    const user = userEvent.setup();
    const props = renderPanel({ selectedVid: 10 });
    await user.click(screen.getByRole("button", { name: "Copy to new workflow" }));
    expect(props.onClone).toHaveBeenCalledWith(10);
  });

  it("explains and disables restore for viewers who cannot edit", () => {
    renderPanel({ selectedVid: 11, canRestore: false });
    expect(screen.getByRole("button", { name: "Restore this version" })).toBeDisabled();
    expect(screen.getByText("Only people who can edit can restore a version.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy to new workflow" })).toBeEnabled();
  });

  it("shows restoring and error states", () => {
    renderPanel({ selectedVid: 11, restoring: true, error: "Restore failed" });
    expect(screen.getByRole("button", { name: /Restoring/ })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("Restore failed");
  });

  it("shows loading and empty states", () => {
    const { unmount } = render(
      <VersionsPanel
        versions={[]}
        loading
        selectedVid={null}
        onSelect={vi.fn()}
        canRestore
        onRestore={vi.fn()}
        onClone={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText("Loading versions…")).toBeInTheDocument();
    unmount();
    renderPanel({ versions: [] });
    expect(screen.getByText("No saved versions yet.")).toBeInTheDocument();
  });

  it("closes from the header", async () => {
    const user = userEvent.setup();
    const props = renderPanel();
    await user.click(screen.getByRole("button", { name: "Close versions" }));
    expect(props.onClose).toHaveBeenCalled();
  });
});

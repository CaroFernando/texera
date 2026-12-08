import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DEFAULT_AUTONOMY, type AutonomySettings } from "@texera-v2/protocol";
import { AgentSettingsDialog, type AgentSettingsDialogProps } from "./AgentSettingsDialog";

function renderDialog(overrides: Partial<AgentSettingsDialogProps> = {}) {
  const props: AgentSettingsDialogProps = {
    open: true,
    settings: DEFAULT_AUTONOMY,
    canEdit: true,
    onSave: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
  render(<AgentSettingsDialog {...props} />);
  return props;
}

describe("AgentSettingsDialog", () => {
  it("renders nothing when closed", () => {
    renderDialog({ open: false });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("is a modal dialog with the current settings selected", () => {
    renderDialog();
    expect(screen.getByRole("dialog", { name: "Texera settings for this workflow" })).toHaveAttribute(
      "aria-modal",
      "true",
    );
    expect(screen.getByRole("radio", { name: /Propose changes for review/ })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Prefer built-in operators" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Anyone who can edit" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Read-only members can ask for edits" })).toBeChecked();
  });

  it("disables Save until something changes, then saves only the changed fields", async () => {
    const user = userEvent.setup();
    const props = renderDialog();
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    await user.click(screen.getByRole("radio", { name: /Apply changes directly/ }));
    await user.click(screen.getByRole("radio", { name: "Never" }));
    await user.click(save);
    expect(props.onSave).toHaveBeenCalledWith({ edit: "auto", udf: "forbidden" });
  });

  it("saves a nested change as the whole readOnlyUsersCanTrigger object", async () => {
    const user = userEvent.setup();
    const props = renderDialog();
    await user.click(screen.getByRole("checkbox", { name: "Read-only members can ask for edits" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(props.onSave).toHaveBeenCalledWith({ readOnlyUsersCanTrigger: { edit: false, run: false } });
  });

  it("closes on Escape", async () => {
    const user = userEvent.setup();
    const props = renderDialog();
    await user.keyboard("{Escape}");
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("closes on Cancel without saving", async () => {
    const user = userEvent.setup();
    const props = renderDialog();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(props.onClose).toHaveBeenCalled();
    expect(props.onSave).not.toHaveBeenCalled();
  });

  it("shows run settings as disabled and coming later", () => {
    renderDialog();
    expect(screen.getByText("Coming with workflow runs")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Ask before running" })).toBeDisabled();
  });

  it("is read-only for members who cannot edit", () => {
    const settings: AutonomySettings = { ...DEFAULT_AUTONOMY, edit: "auto" };
    renderDialog({ canEdit: false, settings });
    expect(screen.getByText("Only people who can edit this workflow can change these settings.")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Apply changes directly/ })).toBeDisabled();
    expect(screen.getByRole("radio", { name: /Apply changes directly/ })).toBeChecked();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
  });

  it("shows saving and error states", () => {
    renderDialog({ saving: true, error: "Could not save settings" });
    expect(screen.getByRole("button", { name: /Saving/ })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("Could not save settings");
  });
});

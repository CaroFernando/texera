import { QueryClientProvider } from "@tanstack/react-query";
import type { WidgetProps } from "@rjsf/utils";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "@/lib/query";
import { jsonResponse } from "@/lib/test-utils";
import { DatasetFileWidget, DatasetFilePicker } from "./DatasetFilePicker";

const DATASETS = [
  {
    dataset: { did: 1, name: "sales", description: "", isPublic: false, creationTime: 1 },
    ownerEmail: "alice@example.com",
    accessPrivilege: "WRITE",
    isOwner: true,
    size: 0,
  },
];

function stubPickerApi() {
  const fn = vi.fn(async (input: string) => {
    if (input === "/api/dataset/list") return jsonResponse(DATASETS);
    if (input === "/api/dataset/1/version/list") {
      return jsonResponse([{ dvid: 10, did: 1, creatorUid: 1, name: "v1", creationTime: 1 }]);
    }
    if (input === "/api/dataset/1/version/10/rootFileNodes") {
      return jsonResponse({
        size: 4,
        fileNodes: [
          { name: "top.json", type: "file", parentDir: "/dataset/alice@example.com/sales/v1", size: 2 },
          {
            name: "dir",
            type: "directory",
            parentDir: "/dataset/alice@example.com/sales/v1",
            children: [{ name: "a.csv", type: "file", parentDir: "/dataset/alice@example.com/sales/v1/dir", size: 2 }],
          },
        ],
      });
    }
    throw new Error(`unexpected ${input}`);
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

function renderPicker(value: string, onChange = vi.fn()) {
  const client = createQueryClient();
  render(
    <QueryClientProvider client={client}>
      <DatasetFilePicker id="path" value={value} onChange={onChange} />
    </QueryClientProvider>,
  );
  return onChange;
}

describe("DatasetFilePicker", () => {
  beforeEach(() => {
    stubPickerApi();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows the current value and lets the path be typed directly", async () => {
    const user = userEvent.setup();
    const onChange = renderPicker("/dataset/x/y/z/a.csv");

    const input = screen.getByRole("textbox");
    expect(input).toHaveValue("/dataset/x/y/z/a.csv");
    await user.type(input, "!");
    expect(onChange).toHaveBeenLastCalledWith("/dataset/x/y/z/a.csv!");
  });

  it("walks dataset, then version, then file and emits the Texera path", async () => {
    const user = userEvent.setup();
    const onChange = renderPicker("");

    await user.click(screen.getByRole("button", { name: "Browse" }));
    const dialog = screen.getByRole("dialog", { name: "Choose a dataset" });
    await user.click(await within(dialog).findByRole("button", { name: /sales/ }));

    await user.click(await screen.findByRole("button", { name: "v1" }));
    expect(await within(dialog).findByText("v1")).toBeInTheDocument();

    await user.click(await screen.findByRole("button", { name: "dir/a.csv" }));

    expect(onChange).toHaveBeenCalledWith("/dataset/alice@example.com/sales/v1/dir/a.csv");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("goes back a step and closes on Escape", async () => {
    const user = userEvent.setup();
    renderPicker("");

    await user.click(screen.getByRole("button", { name: "Browse" }));
    await user.click(await screen.findByRole("button", { name: /sales/ }));
    expect(await screen.findByRole("button", { name: "v1" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("button", { name: /sales/ })).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("DatasetFileWidget", () => {
  it("writes the typed value and clears to undefined when emptied", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const props = {
      id: "prop_fileName",
      value: "a",
      onChange,
      disabled: false,
      readonly: false,
      placeholder: "",
    } as unknown as WidgetProps;
    render(
      <QueryClientProvider client={createQueryClient()}>
        <DatasetFileWidget {...props} />
      </QueryClientProvider>,
    );

    await user.clear(screen.getByRole("textbox"));
    expect(onChange).toHaveBeenLastCalledWith(undefined);
  });
});

import { describe, expect, it, vi, beforeAll } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Composer, type ComposerProps } from "./Composer";
import { MEMBERS } from "./test-helpers";
import { MAX_ATTACHMENT_BYTES } from "@texera-v2/protocol";

const ID = "9b1e6a3e-0c1f-4b8e-9a7e-1d2c3b4a5f60";

beforeAll(() => {
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
});

const png = (name = "chart.png") => new File(["x"], name, { type: "image/png" });

function renderComposer(overrides: Partial<ComposerProps> = {}) {
  const props: ComposerProps = {
    members: MEMBERS,
    agents: [],
    operators: [],
    onSend: vi.fn(),
    onUploadImage: vi.fn(async () => ({ attachmentId: ID, width: 800, height: 600 })),
    ...overrides,
  };
  render(<Composer {...props} />);
  return {
    props,
    box: screen.getByRole("textbox"),
    dropZone: screen.getByRole("textbox").closest("div.rounded-xl") as HTMLElement,
  };
}

const sendButton = () => screen.getByRole("button", { name: "Send" });

describe("Composer images", () => {
  it("hides the attach button and ignores pastes without onUploadImage", () => {
    const { box } = renderComposer({ onUploadImage: undefined });
    expect(screen.queryByRole("button", { name: "Attach image" })).toBeNull();
    fireEvent.paste(box, { clipboardData: { items: [{ kind: "file", type: "image/png", getAsFile: () => png() }] } });
    expect(screen.queryByRole("list", { name: "Attachments" })).toBeNull();
  });

  it("uploads a picked image and includes it after the text when sent", async () => {
    const user = userEvent.setup();
    const { props, box } = renderComposer();
    expect(screen.getByRole("button", { name: "Attach image" })).toBeInTheDocument();
    await user.upload(screen.getByLabelText("Image files"), png());
    expect(props.onUploadImage).toHaveBeenCalledTimes(1);
    expect(await screen.findByAltText("chart.png")).toBeInTheDocument();
    await user.type(box, "look at this");
    await user.keyboard("{Enter}");
    expect(props.onSend).toHaveBeenCalledWith(
      [
        { type: "text", text: "look at this" },
        { type: "image", attachmentId: ID, width: 800, height: 600 },
      ],
      { alsoToChannel: false },
    );
  });

  it("sends an image on its own", async () => {
    const user = userEvent.setup();
    const { props } = renderComposer();
    await user.upload(screen.getByLabelText("Image files"), png());
    await screen.findByAltText("chart.png");
    await vi.waitFor(() => expect(sendButton()).toBeEnabled());
    await user.click(sendButton());
    expect(props.onSend).toHaveBeenCalledWith([{ type: "image", attachmentId: ID, width: 800, height: 600 }], {
      alsoToChannel: false,
    });
    expect(screen.queryByRole("list", { name: "Attachments" })).toBeNull();
  });

  it("uploads a pasted image", async () => {
    const { props, box } = renderComposer();
    fireEvent.paste(box, {
      clipboardData: { items: [{ kind: "file", type: "image/png", getAsFile: () => png("paste.png") }] },
    });
    expect(props.onUploadImage).toHaveBeenCalledWith(expect.objectContaining({ name: "paste.png" }));
    expect(await screen.findByAltText("paste.png")).toBeInTheDocument();
  });

  it("leaves plain-text pastes alone", () => {
    const { props, box } = renderComposer();
    fireEvent.paste(box, { clipboardData: { items: [{ kind: "string", type: "text/plain", getAsFile: () => null }] } });
    expect(props.onUploadImage).not.toHaveBeenCalled();
  });

  it("uploads dropped files", async () => {
    const { props, dropZone } = renderComposer();
    fireEvent.drop(dropZone, { dataTransfer: { files: [png("drop.png")], types: ["Files"] } });
    expect(props.onUploadImage).toHaveBeenCalledWith(expect.objectContaining({ name: "drop.png" }));
    expect(await screen.findByAltText("drop.png")).toBeInTheDocument();
  });

  it("rejects a wrong file type with an inline error and does not upload", async () => {
    const user = userEvent.setup({ applyAccept: false });
    const { props } = renderComposer();
    await user.upload(screen.getByLabelText("Image files"), new File(["t"], "notes.txt", { type: "text/plain" }));
    expect(props.onUploadImage).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("notes.txt: use a PNG, JPEG, WebP or GIF image");
  });

  it("rejects an oversize image with an inline error and does not upload", async () => {
    const user = userEvent.setup();
    const { props } = renderComposer();
    const big = new File([new Uint8Array(MAX_ATTACHMENT_BYTES + 1)], "big.png", { type: "image/png" });
    await user.upload(screen.getByLabelText("Image files"), big);
    expect(props.onUploadImage).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("big.png is larger than 5 MB");
  });

  it("disables sending while an upload is pending, and resumes when it finishes", async () => {
    const user = userEvent.setup();
    let finish!: (v: { attachmentId: string }) => void;
    const upload = vi.fn(() => new Promise<{ attachmentId: string }>(r => (finish = r)));
    const { props, box } = renderComposer({ onUploadImage: upload });
    await user.upload(screen.getByLabelText("Image files"), png());
    await user.type(box, "hi");
    expect(sendButton()).toBeDisabled();
    expect(screen.getByRole("status", { name: "Uploading chart.png" })).toBeInTheDocument();
    await user.keyboard("{Enter}");
    expect(props.onSend).not.toHaveBeenCalled();
    finish({ attachmentId: ID });
    await vi.waitFor(() => expect(sendButton()).toBeEnabled());
    await user.keyboard("{Enter}");
    expect(props.onSend).toHaveBeenCalledWith(
      [
        { type: "text", text: "hi" },
        { type: "image", attachmentId: ID },
      ],
      { alsoToChannel: false },
    );
  });

  it("shows a failed upload and does not send it", async () => {
    const user = userEvent.setup();
    const upload = vi.fn(() => Promise.reject(new Error("network down")));
    const { props, box } = renderComposer({ onUploadImage: upload });
    await user.upload(screen.getByLabelText("Image files"), png());
    const failed = await screen.findByRole("img", { name: "Upload failed: chart.png" });
    expect(failed).toHaveAttribute("title", "network down");
    await user.type(box, "text only");
    await user.keyboard("{Enter}");
    expect(props.onSend).toHaveBeenCalledWith([{ type: "text", text: "text only" }], { alsoToChannel: false });
  });

  it("removes a pending image before it is sent", async () => {
    const user = userEvent.setup();
    const { props } = renderComposer();
    await user.upload(screen.getByLabelText("Image files"), png());
    const list = await screen.findByRole("list", { name: "Attachments" });
    await user.click(within(list).getByRole("button", { name: "Remove chart.png" }));
    expect(screen.queryByRole("list", { name: "Attachments" })).toBeNull();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:preview");
    expect(sendButton()).toBeDisabled();
    expect(props.onSend).not.toHaveBeenCalled();
  });
});

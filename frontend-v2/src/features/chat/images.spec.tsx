import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Part } from "@texera-v2/protocol";
import { ChatImagesProvider } from "./ChatImages";
import { Parts } from "./Parts";
import type { ImageResolver } from "./image-context";
import { attachmentProblem, thumbnailSize } from "./image-model";

const ID = "9b1e6a3e-0c1f-4b8e-9a7e-1d2c3b4a5f60";
const imagePart: Part = { type: "image", attachmentId: ID, alt: "Histogram", width: 1200, height: 600 };

function renderImage(resolve: ImageResolver, part: Part = imagePart) {
  return render(
    <ChatImagesProvider resolve={resolve}>
      <Parts parts={[part]} operatorName={() => undefined} />
    </ChatImagesProvider>,
  );
}

describe("thumbnailSize and attachmentProblem", () => {
  it("fits images inside 360x240 keeping the aspect ratio, and never scales up", () => {
    expect(thumbnailSize(1200, 600)).toEqual({ width: 360, height: 180 });
    expect(thumbnailSize(800, 1200)).toEqual({ width: 160, height: 240 });
    expect(thumbnailSize(100, 50)).toEqual({ width: 100, height: 50 });
    expect(thumbnailSize(undefined, 50)).toBeNull();
  });

  it("rejects other media types and files over 5 MB", () => {
    expect(attachmentProblem({ name: "notes.txt", type: "text/plain", size: 10 })).toBe(
      "notes.txt: use a PNG, JPEG, WebP or GIF image",
    );
    expect(attachmentProblem({ name: "big.png", type: "image/png", size: 5 * 1024 * 1024 + 1 })).toBe(
      "big.png is larger than 5 MB",
    );
    expect(attachmentProblem({ name: "ok.png", type: "image/png", size: 1000 })).toBeNull();
  });
});

describe("ChatImage", () => {
  it("shows a skeleton while loading", () => {
    renderImage(() => ({ url: null, loading: true }));
    expect(screen.getByRole("status", { name: "Loading image" })).toBeInTheDocument();
  });

  it("shows an unavailable placeholder on error", () => {
    renderImage(() => ({ url: null, loading: false, error: "gone" }));
    expect(screen.getByRole("img", { name: "Histogram (unavailable)" })).toHaveTextContent("Image unavailable");
  });

  it("shows an unavailable placeholder when no provider is mounted", () => {
    render(<Parts parts={[imagePart]} operatorName={() => undefined} />);
    expect(screen.getByRole("img", { name: /unavailable/ })).toBeInTheDocument();
  });

  it("renders the thumbnail at the fitted size with its alt text", () => {
    renderImage(() => ({ url: "blob:chart", loading: false }));
    const img = screen.getByAltText("Histogram");
    expect(img).toHaveAttribute("src", "blob:chart");
    expect(img).toHaveAttribute("width", "360");
    expect(img).toHaveAttribute("height", "180");
  });

  it("falls back to 'Image' as the alt text", () => {
    renderImage(() => ({ url: "blob:x", loading: false }), { type: "image", attachmentId: ID });
    expect(screen.getByAltText("Image")).toBeInTheDocument();
  });

  it("opens an accessible lightbox that closes on Escape", async () => {
    const user = userEvent.setup();
    renderImage(() => ({ url: "blob:chart", loading: false }));
    await user.click(screen.getByRole("button", { name: "Open Histogram" }));
    const dialog = screen.getByRole("dialog", { name: "Histogram" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(within(dialog).getByAltText("Histogram")).toHaveAttribute("src", "blob:chart");
    const link = within(dialog).getByRole("link", { name: /Open in new tab/ });
    expect(link).toHaveAttribute("href", "blob:chart");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("closes the lightbox from its close button and from the backdrop", async () => {
    const user = userEvent.setup();
    renderImage(() => ({ url: "blob:chart", loading: false }));
    await user.click(screen.getByRole("button", { name: "Open Histogram" }));
    await user.click(screen.getByRole("button", { name: "Close image" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Open Histogram" }));
    await user.click(document.querySelector(".fixed.inset-0") as HTMLElement);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

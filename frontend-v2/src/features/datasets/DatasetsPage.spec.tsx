import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSession } from "@/lib/session";
import { createQueryClient } from "@/lib/query";
import { jsonResponse, makeToken } from "@/lib/test-utils";
import { DatasetsPage } from "./DatasetsPage";

const token = makeToken({ sub: "alice", userId: 1, email: "alice@example.com", role: "REGULAR", exp: 4_000_000_000 });

interface Row {
  dataset: { did: number; name: string; description: string; isPublic: boolean; creationTime: number };
  ownerEmail: string;
  accessPrivilege: string;
  isOwner: boolean;
  size: number;
}

function row(did: number, name: string, isPublic = false): Row {
  return {
    dataset: { did, name, description: "", isPublic, creationTime: 1_000 + did },
    ownerEmail: "alice@example.com",
    accessPrivilege: "WRITE",
    isOwner: true,
    size: 0,
  };
}

/** A small in-memory stand-in for the file-service: each test seeds `datasets` and the handlers read them. */
function fakeServer(initial: Row[]) {
  const state = {
    datasets: [...initial],
    versions: [] as { dvid: number; did: number; creatorUid: number; name: string; creationTime: number }[],
    uploads: [] as string[],
    uploadStatus: 200,
  };
  const fn = vi.fn(async (input: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    const url = input;
    if (method === "GET" && url === "/api/dataset/list") return jsonResponse(state.datasets);
    if (method === "POST" && url === "/api/dataset/create") {
      const body = JSON.parse(String(init.body)) as { datasetName: string; isDatasetPublic: boolean };
      const created = row(state.datasets.length + 1, body.datasetName, body.isDatasetPublic);
      state.datasets.push(created);
      return jsonResponse(created);
    }
    if (method === "GET" && url === "/api/dataset/1/version/list") return jsonResponse(state.versions);
    if (method === "POST" && url === "/api/dataset/1/version/create") {
      const name = String(init.body);
      const version = { dvid: 20 + state.versions.length, did: 1, creatorUid: 1, name, creationTime: 5_000 };
      state.versions.unshift(version);
      return jsonResponse({ datasetVersion: version, fileNodes: [] });
    }
    if (method === "GET" && url.startsWith("/api/dataset/1/version/") && url.endsWith("/rootFileNodes")) {
      return jsonResponse({
        size: 1,
        fileNodes: [{ name: "readme.txt", type: "file", parentDir: "/dataset/x", size: 12 }],
      });
    }
    if (method === "POST" && url.startsWith("/api/dataset/1/upload?")) {
      state.uploads.push(url);
      if (state.uploadStatus !== 200) {
        return new Response(JSON.stringify({ message: "quota exceeded" }), { status: state.uploadStatus });
      }
      return new Response("", { status: 200 });
    }
    throw new Error(`unexpected ${method} ${url}`);
  });
  vi.stubGlobal("fetch", fn);
  return { fn, state };
}

function renderPage() {
  const client = createQueryClient();
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/datasets"]}>
        <DatasetsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("DatasetsPage", () => {
  beforeEach(() => {
    useSession.getState().signIn(token);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    useSession.getState().signOut();
  });

  it("shows an empty state with a way to create the first dataset", async () => {
    fakeServer([]);
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText("No datasets yet")).toBeInTheDocument();
    await user.click(screen.getAllByRole("button", { name: "New dataset" })[0]!);

    const dialog = screen.getByRole("dialog", { name: "New dataset" });
    expect(within(dialog).getByRole("button", { name: "Create dataset" })).toBeDisabled();
  });

  it("creates a dataset from the dialog and opens its detail view", async () => {
    const { fn, state } = fakeServer([]);
    const user = userEvent.setup();
    renderPage();

    await screen.findByText("No datasets yet");
    await user.click(screen.getAllByRole("button", { name: "New dataset" })[0]!);
    const dialog = screen.getByRole("dialog", { name: "New dataset" });
    await user.type(within(dialog).getByLabelText("Name"), "  Sales  ");
    await user.click(within(dialog).getByLabelText("Make public"));
    await user.click(within(dialog).getByRole("button", { name: "Create dataset" }));

    expect(await screen.findByRole("heading", { name: "Sales" })).toBeInTheDocument();
    const create = fn.mock.calls.find(([url]) => url === "/api/dataset/create")!;
    expect(JSON.parse(String(create[1]!.body))).toMatchObject({ datasetName: "Sales", isDatasetPublic: true });
    expect(state.datasets).toHaveLength(1);
  });

  it("lists datasets with visibility and ownership", async () => {
    fakeServer([row(1, "sales"), row(2, "open data", true)]);
    renderPage();

    const list = await screen.findByRole("list");
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    // Newest first: "open data" (did 2) is created after "sales" (did 1).
    expect(within(items[0]!).getByRole("button", { name: "open data" })).toBeInTheDocument();
    expect(within(items[0]!).getByText("Public")).toBeInTheDocument();
    expect(within(items[1]!).getByText("Private")).toBeInTheDocument();
    expect(within(items[1]!).getByText("You")).toBeInTheDocument();
  });

  it("opens a dataset, shows versions and the selected version's files, and creates a version", async () => {
    const { fn, state } = fakeServer([row(1, "sales")]);
    state.versions.push({ dvid: 10, did: 1, creatorUid: 1, name: "v1", creationTime: 4_000 });
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "sales" }));
    expect(await screen.findByRole("heading", { name: "sales" })).toBeInTheDocument();
    expect(await screen.findByText("readme.txt")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /v1/ })).toHaveAttribute("aria-pressed", "true");

    await user.type(screen.getByLabelText("Version name"), "v2");
    await user.click(screen.getByRole("button", { name: "Create version" }));

    await waitFor(() => expect(screen.getByRole("button", { name: /^v2/ })).toBeInTheDocument());
    const create = fn.mock.calls.find(([url]) => url === "/api/dataset/1/version/create")!;
    expect(create[1]!.body).toBe("v2");
    expect(screen.getByRole("button", { name: /^v2/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("explains that a dataset without versions has no files to browse", async () => {
    fakeServer([row(1, "sales")]);
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "sales" }));
    expect(await screen.findByText("No versions yet. Upload files, then create a version.")).toBeInTheDocument();
    expect(screen.getByText("Create a version to browse its files.")).toBeInTheDocument();
  });

  it("uploads a chosen file into the draft and reports progress as done", async () => {
    const { state } = fakeServer([row(1, "sales")]);
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "sales" }));
    const input = await screen.findByLabelText("Choose files to upload");
    await user.upload(input, new File(["a,b"], "data.csv", { type: "text/csv" }));

    expect(await screen.findByText("Done")).toBeInTheDocument();
    expect(state.uploads).toEqual([
      `/api/dataset/1/upload?filePath=${encodeURIComponent(encodeURIComponent("data.csv"))}`,
    ]);
    expect(screen.getByRole("progressbar", { name: "Upload progress for data.csv" })).toHaveAttribute(
      "aria-valuenow",
      "100",
    );
  });

  it("shows a per-file error when an upload fails", async () => {
    const { state } = fakeServer([row(1, "sales")]);
    state.uploadStatus = 413;
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "sales" }));
    await user.upload(await screen.findByLabelText("Choose files to upload"), new File(["x"], "big.csv"));

    expect(await screen.findByRole("alert")).toHaveTextContent("big.csv: quota exceeded");
    expect(screen.getByText("Failed")).toBeInTheDocument();
  });

  it("hides upload and version controls for datasets the user cannot write", async () => {
    const shared = { ...row(1, "shared"), isOwner: false, accessPrivilege: "READ", ownerEmail: "bob@example.com" };
    fakeServer([shared]);
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "shared" }));
    await screen.findByText("No versions yet. Upload files, then create a version.");
    expect(screen.queryByLabelText("Choose files to upload")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create version" })).not.toBeInTheDocument();
  });
});

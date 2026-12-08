import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSession } from "../session";
import { jsonResponse, makeToken } from "../test-utils";
import { ApiError } from "./client";
import {
  MULTIPART_PART_BYTES,
  SINGLE_UPLOAD_MAX_BYTES,
  createDataset,
  createVersion,
  datasetFilePath,
  listDatasets,
  listVersions,
  uploadFile,
  versionFileTree,
} from "./datasets";

const token = makeToken({ sub: "alice", userId: 1, exp: 4_000_000_000 });

function row(did: number, name: string, opts: { isOwner?: boolean; access?: string; created?: number } = {}) {
  return {
    dataset: { did, name, description: `${name} desc`, isPublic: false, creationTime: opts.created ?? 1_000 },
    ownerEmail: "alice@example.com",
    accessPrivilege: opts.access ?? "WRITE",
    isOwner: opts.isOwner ?? true,
    size: 0,
  };
}

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;

/** Routes each fetch by "METHOD path-with-query" prefix. Records every call. */
function routeFetch(routes: Record<string, Handler>) {
  const fn = vi.fn(async (input: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    const key = Object.keys(routes).find(k => {
      const [m, prefix] = k.split(" ", 2) as [string, string];
      return m === method && input.startsWith(prefix);
    });
    if (!key) throw new Error(`unexpected ${method} ${input}`);
    return routes[key]!(input, init);
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

function calls(fn: ReturnType<typeof routeFetch>) {
  return fn.mock.calls.map(([url, init]) => ({ url: String(url), init: (init ?? {}) as RequestInit }));
}

beforeEach(() => {
  useSession.getState().signIn(token);
});

afterEach(() => {
  vi.unstubAllGlobals();
  useSession.getState().signOut();
});

describe("listDatasets", () => {
  it("GETs /api/dataset/list, marks writable datasets and sorts newest first", async () => {
    const fn = routeFetch({
      "GET /api/dataset/list": () =>
        jsonResponse([
          row(1, "old", { created: 100 }),
          row(2, "shared", { isOwner: false, access: "READ", created: 300 }),
          row(3, "granted", { isOwner: false, access: "WRITE", created: 200 }),
        ]),
    });

    const list = await listDatasets();

    expect(calls(fn)[0]!.url).toBe("/api/dataset/list");
    expect(list.map(d => [d.did, d.canWrite])).toEqual([
      [2, false],
      [3, true],
      [1, true],
    ]);
    expect(list[0]).toMatchObject({ name: "shared", ownerEmail: "alice@example.com", creationTime: 300, size: 0 });
  });

  it("rejects a body that does not match the dashboard shape", async () => {
    routeFetch({ "GET /api/dataset/list": () => jsonResponse([{ nope: true }]) });
    await expect(listDatasets()).rejects.toMatchObject({ status: 0, code: "invalid_response" });
  });
});

describe("createDataset", () => {
  it("POSTs the Texera create body and returns the created dataset", async () => {
    const fn = routeFetch({ "POST /api/dataset/create": () => jsonResponse(row(9, "Sales")) });

    const created = await createDataset({ name: "  Sales ", description: "Q3", isPublic: true });

    const { url, init } = calls(fn)[0]!;
    expect(url).toBe("/api/dataset/create");
    expect(JSON.parse(String(init.body))).toEqual({
      datasetName: "Sales",
      datasetDescription: "Q3",
      isDatasetPublic: true,
      isDatasetDownloadable: false,
    });
    expect(created.did).toBe(9);
  });
});

describe("versions and file tree", () => {
  it("listVersions GETs /api/dataset/:did/version/list", async () => {
    const fn = routeFetch({
      "GET /api/dataset/4/version/list": () =>
        jsonResponse([{ dvid: 12, did: 4, creatorUid: 1, name: "v2", versionHash: "h", creationTime: 5 }]),
    });

    const versions = await listVersions(4);

    expect(calls(fn)[0]!.url).toBe("/api/dataset/4/version/list");
    expect(versions).toEqual([{ dvid: 12, did: 4, name: "v2", creationTime: 5 }]);
  });

  it("createVersion POSTs the name as text/plain and returns datasetVersion from the envelope", async () => {
    const fn = routeFetch({
      "POST /api/dataset/4/version/create": () =>
        jsonResponse({ datasetVersion: { dvid: 13, did: 4, creatorUid: 1, name: "first cut" }, fileNodes: [] }),
    });

    const version = await createVersion(4, " first cut ");

    const { url, init } = calls(fn)[0]!;
    expect(url).toBe("/api/dataset/4/version/create");
    expect(init.body).toBe("first cut");
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("text/plain");
    expect(version).toEqual({ dvid: 13, did: 4, name: "first cut", creationTime: null });
  });

  it("versionFileTree GETs rootFileNodes and returns the root nodes", async () => {
    const fn = routeFetch({
      "GET /api/dataset/4/version/13/rootFileNodes": () =>
        jsonResponse({
          size: 3,
          fileNodes: [{ name: "a.csv", type: "file", parentDir: "/dataset/x", size: 3 }],
        }),
    });

    const nodes = await versionFileTree(4, 13);

    expect(calls(fn)[0]!.url).toBe("/api/dataset/4/version/13/rootFileNodes");
    expect(nodes).toEqual([{ name: "a.csv", type: "file", parentDir: "/dataset/x", size: 3 }]);
  });
});

describe("uploadFile", () => {
  it("sends a small file as one octet-stream POST with the encoded filePath", async () => {
    const fn = routeFetch({ "POST /api/dataset/7/upload": () => new Response("", { status: 200 }) });
    const progress: number[] = [];
    const file = new Blob(["a,b\n1,2\n"]);

    await uploadFile({ did: 7, ownerEmail: "alice@example.com", name: "ds" }, "dir/a b.csv", file, p =>
      progress.push(p),
    );

    const { url, init } = calls(fn)[0]!;
    expect(url).toBe(`/api/dataset/7/upload?filePath=${encodeURIComponent(encodeURIComponent("dir/a b.csv"))}`);
    expect(init.body).toBe(file);
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/octet-stream");
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${token}`);
    expect(progress).toEqual([0, 1]);
  });

  it("uses multipart with 5 MiB parts above the single-upload limit and uploads only missing parts", async () => {
    const size = SINGLE_UPLOAD_MAX_BYTES + 1;
    const partCount = Math.ceil(size / MULTIPART_PART_BYTES);
    const fake = { size, slice: vi.fn(() => new Blob(["chunk"])) } as unknown as Blob;
    const fn = routeFetch({
      "POST /api/dataset/multipart-upload?type=init": () =>
        jsonResponse({ missingParts: [2, partCount], completedPartsCount: 1 }),
      "POST /api/dataset/multipart-upload/part": () => new Response("", { status: 200 }),
      "POST /api/dataset/multipart-upload?type=finish": () => new Response("", { status: 200 }),
    });
    const progress: number[] = [];

    await uploadFile({ did: 7, ownerEmail: "alice@example.com", name: "ds" }, "big.bin", fake, p => progress.push(p));

    const urls = calls(fn).map(c => c.url);
    const enc = encodeURIComponent(encodeURIComponent("big.bin"));
    expect(urls[0]).toBe(
      `/api/dataset/multipart-upload?type=init&ownerEmail=alice%40example.com&datasetName=ds&filePath=${enc}` +
        `&fileSizeBytes=${size}&partSizeBytes=${MULTIPART_PART_BYTES}&restart=false`,
    );
    const partUrls = urls.filter(u => u.startsWith("/api/dataset/multipart-upload/part"));
    expect(partUrls).toEqual([
      `/api/dataset/multipart-upload/part?ownerEmail=alice%40example.com&datasetName=ds&filePath=${enc}&partNumber=2`,
      `/api/dataset/multipart-upload/part?ownerEmail=alice%40example.com&datasetName=ds&filePath=${enc}&partNumber=${partCount}`,
    ]);
    expect(fake.slice).toHaveBeenCalledWith(MULTIPART_PART_BYTES, 2 * MULTIPART_PART_BYTES);
    expect(urls[urls.length - 1]).toBe(
      `/api/dataset/multipart-upload?type=finish&ownerEmail=alice%40example.com&datasetName=ds&filePath=${enc}`,
    );
    expect(progress[0]).toBeCloseTo(1 / partCount);
    expect(progress[progress.length - 1]).toBe(1);
  });

  it("aborts the multipart session and rethrows when a part fails", async () => {
    const size = SINGLE_UPLOAD_MAX_BYTES + 1;
    const fake = { size, slice: vi.fn(() => new Blob(["x"])) } as unknown as Blob;
    const fn = routeFetch({
      "POST /api/dataset/multipart-upload?type=init": () => jsonResponse({ missingParts: [1], completedPartsCount: 0 }),
      "POST /api/dataset/multipart-upload/part": () =>
        new Response(JSON.stringify({ message: "disk full" }), { status: 500 }),
      "POST /api/dataset/multipart-upload?type=abort": () => new Response("", { status: 200 }),
    });

    await expect(uploadFile({ did: 7, ownerEmail: "a@b.c", name: "ds" }, "f", fake)).rejects.toMatchObject({
      status: 500,
      message: "disk full",
    });
    expect(calls(fn).some(c => c.url.includes("type=abort"))).toBe(true);
  });

  it("surfaces an ApiError with the server message on a failed small upload", async () => {
    routeFetch({
      "POST /api/dataset/7/upload": () => new Response(JSON.stringify({ message: "no access" }), { status: 403 }),
    });
    const error = await uploadFile({ did: 7, ownerEmail: "a@b.c", name: "ds" }, "f", new Blob(["x"])).catch(e => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 403, message: "no access" });
  });
});

describe("datasetFilePath", () => {
  it("builds the /dataset/<owner>/<name>/<version>/<file> path and strips leading slashes", () => {
    expect(datasetFilePath("alice@example.com", "sales", "v1", "/dir/a.csv")).toBe(
      "/dataset/alice@example.com/sales/v1/dir/a.csv",
    );
    expect(datasetFilePath("a@b.c", "ds", "v2", "x.json")).toBe("/dataset/a@b.c/ds/v2/x.json");
  });
});

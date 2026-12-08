import { describe, expect, it, vi } from "vitest";
import { EMPTY_WORKFLOW_CONTENT } from "@texera-v2/protocol";
import { createTexeraClient, parseWorkflowContent, TexeraError } from "./client";

function stub(handler: (url: string, init: RequestInit) => Response) {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => handler(String(input), init ?? {}));
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("createTexeraClient.getWorkflow", () => {
  it("GETs /api/workflow/{wid} with the bearer token and parses the content string", async () => {
    const fetchImpl = stub(() =>
      json({
        wid: 5,
        name: "Flights",
        description: "d",
        content: JSON.stringify({ operators: [], links: [], operatorPositions: {}, commentBoxes: [], settings: {} }),
        readonly: true,
      }),
    );
    const client = createTexeraClient("http://dash:8080/", fetchImpl as unknown as typeof fetch);
    const wf = await client.getWorkflow(5, "tok");

    expect(fetchImpl.mock.calls[0][0]).toBe("http://dash:8080/api/workflow/5");
    expect((fetchImpl.mock.calls[0][1] as RequestInit).method).toBe("GET");
    expect((fetchImpl.mock.calls[0][1] as RequestInit).headers).toMatchObject({ Authorization: "Bearer tok" });
    expect(wf).toMatchObject({ wid: 5, name: "Flights", description: "d", readonly: true });
    expect(wf.content.operators).toEqual([]);
  });

  it("treats an empty or invalid content string as an empty workflow", async () => {
    for (const content of ["", "   ", "{not json", "[1,2]", "5"]) {
      const client = createTexeraClient(
        "http://d",
        stub(() => json({ wid: 1, name: "n", description: "", content, readonly: false })) as unknown as typeof fetch,
      );
      expect((await client.getWorkflow(1, "t")).content).toEqual(EMPTY_WORKFLOW_CONTENT);
    }
  });

  it("throws TexeraError with the status and the JSON message on a non-2xx answer", async () => {
    const client = createTexeraClient(
      "http://d",
      stub(() => json({ message: "No sufficient access privilege." }, 403)) as unknown as typeof fetch,
    );
    const err = await client.getWorkflow(1, "t").catch(e => e);
    expect(err).toBeInstanceOf(TexeraError);
    expect(err.status).toBe(403);
    expect(err.message).toBe("No sufficient access privilege.");
  });

  it("uses the raw text or the status text when the error body is not JSON", async () => {
    const textClient = createTexeraClient(
      "http://d",
      stub(() => new Response("gone", { status: 404 })) as unknown as typeof fetch,
    );
    await expect(textClient.getWorkflow(1, "t")).rejects.toMatchObject({ status: 404, message: "gone" });

    const emptyClient = createTexeraClient(
      "http://d",
      stub(() => new Response("", { status: 401, statusText: "Unauthorized" })) as unknown as typeof fetch,
    );
    await expect(emptyClient.getWorkflow(1, "t")).rejects.toMatchObject({ status: 401, message: "Unauthorized" });
  });
});

describe("createTexeraClient.persistWorkflow", () => {
  it("POSTs wid, name, description and the content as a JSON string", async () => {
    const fetchImpl = stub(() => json({}));
    const client = createTexeraClient("http://d", fetchImpl as unknown as typeof fetch);
    const content = { ...EMPTY_WORKFLOW_CONTENT, operators: [] };
    await client.persistWorkflow({ wid: 9, name: "N", description: "D", content }, "tok");

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://d/api/workflow/persist");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({ Authorization: "Bearer tok", "Content-Type": "application/json" });
    expect(JSON.parse(init.body as string)).toEqual({
      wid: 9,
      name: "N",
      description: "D",
      content: JSON.stringify(content),
    });
  });

  it("throws TexeraError when the dashboard rejects the write", async () => {
    const client = createTexeraClient(
      "http://d",
      stub(() => json({ message: "boom" }, 500)) as unknown as typeof fetch,
    );
    await expect(
      client.persistWorkflow({ wid: 1, name: "n", description: "", content: EMPTY_WORKFLOW_CONTENT }, "t"),
    ).rejects.toMatchObject({ status: 500, message: "boom" });
  });
});

describe("parseWorkflowContent", () => {
  it("fills missing fields from the empty workflow", () => {
    const parsed = parseWorkflowContent('{"operators":[{"operatorID":"a"}]}');
    expect(parsed.operators).toHaveLength(1);
    expect(parsed.links).toEqual([]);
    expect(parsed.settings).toEqual(EMPTY_WORKFLOW_CONTENT.settings);
  });
});

describe("createTexeraClient access calls", () => {
  it("GETs the owner name as plain text", async () => {
    const fetchImpl = stub(() => new Response("texera\n", { status: 200 }));
    const client = createTexeraClient("http://d", fetchImpl as unknown as typeof fetch);
    expect(await client.getOwnerName(33, "tok")).toBe("texera");
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://d/api/access/workflow/owner/33");
    expect(init.headers).toMatchObject({ Authorization: "Bearer tok" });
  });

  it("throws TexeraError when the owner lookup is refused", async () => {
    const client = createTexeraClient(
      "http://d",
      stub(() => json({ message: "No sufficient access privilege." }, 403)) as unknown as typeof fetch,
    );
    await expect(client.getOwnerName(33, "t")).rejects.toMatchObject({ status: 403 });
  });

  it("GETs the access list and keeps READ/WRITE entries with email, name and privilege", async () => {
    const fetchImpl = stub(() =>
      json([
        { email: "ana@x.io", name: "ana", privilege: "WRITE" },
        { email: "bo@x.io", name: "bo", privilege: "READ" },
        { email: "none@x.io", name: "none", privilege: "NONE" },
        { name: "no-email", privilege: "READ" },
      ]),
    );
    const client = createTexeraClient("http://d", fetchImpl as unknown as typeof fetch);
    const list = await client.getAccessList(33, "tok");
    const [url] = fetchImpl.mock.calls[0] as unknown as [string];
    expect(url).toBe("http://d/api/access/workflow/list/33");
    expect(list).toEqual([
      { email: "ana@x.io", name: "ana", privilege: "WRITE" },
      { email: "bo@x.io", name: "bo", privilege: "READ" },
    ]);
  });

  it("returns an empty list when the body is not an array", async () => {
    const client = createTexeraClient("http://d", stub(() => json({})) as unknown as typeof fetch);
    expect(await client.getAccessList(1, "t")).toEqual([]);
  });

  it("throws TexeraError when the access list is refused", async () => {
    const client = createTexeraClient(
      "http://d",
      stub(() => json({ message: "nope" }, 401)) as unknown as typeof fetch,
    );
    await expect(client.getAccessList(1, "t")).rejects.toMatchObject({ status: 401, message: "nope" });
  });
});

/**
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

// Exercises the /agents/:id/react WebSocket protocol end to end: the snapshot
// sent on connect, the status lifecycle frames, the stop command, the prompt
// request (with a stubbed run), and the error paths. These drive the real
// socket via app.listen + a WebSocket client, since app.handle() does not
// perform WS upgrades.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { buildApp, _resetAgentStoreForTests, _getAgentForTests } from "./server";
import { env } from "./config/env";

const API = env.API_PREFIX;

let app: ReturnType<typeof buildApp>;
let port: number;
const openSockets: WebSocket[] = [];

function mintTestToken(): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      sub: "tester",
      userId: 1,
      email: "tester@example.com",
      role: "REGULAR",
      exp: Math.floor(Date.now() / 1000) + 3600,
    })
  ).toString("base64url");
  return `${header}.${payload}.test-signature`;
}

const TOKEN = mintTestToken();

async function createAgent(): Promise<string> {
  const res = await app.handle(
    new Request(`http://localhost${API}/agents`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ modelType: "test-model" }),
    })
  );
  const body = (await res.json()) as { id: string };
  return body.id;
}

interface Collector {
  waitFor(predicate: (m: any) => boolean, timeoutMs?: number): Promise<any>;
  /** Every frame received so far, in arrival order. */
  frames(): any[];
}

// Attaches a message listener immediately (before `open`) so no frame — not even
// the snapshot the server sends on connect — is missed, then resolves waiters
// from a buffer.
function collect(ws: WebSocket): Collector {
  const buffer: any[] = [];
  const waiters: { predicate: (m: any) => boolean; resolve: (m: any) => void }[] = [];
  ws.addEventListener("message", ev => {
    let data: any;
    try {
      data = JSON.parse(ev.data as string);
    } catch {
      return;
    }
    buffer.push(data);
    const i = waiters.findIndex(w => w.predicate(data));
    if (i >= 0) {
      waiters[i].resolve(data);
      waiters.splice(i, 1);
    }
  });
  return {
    frames: () => [...buffer],
    waitFor(predicate, timeoutMs = 2000) {
      const found = buffer.find(predicate);
      if (found) return Promise.resolve(found);
      return new Promise((resolve, reject) => {
        let timer: ReturnType<typeof setTimeout>;
        const w = {
          predicate,
          resolve: (m: any) => {
            clearTimeout(timer);
            resolve(m);
          },
        };
        waiters.push(w);
        timer = setTimeout(() => {
          const idx = waiters.indexOf(w);
          if (idx >= 0) {
            waiters.splice(idx, 1);
            reject(new Error("timed out waiting for a matching WS frame"));
          }
        }, timeoutMs);
      });
    },
  };
}

function connect(agentId: string): { ws: WebSocket; messages: Collector } {
  const ws = new WebSocket(`ws://localhost:${port}${API}/agents/${agentId}/react`);
  openSockets.push(ws);
  return { ws, messages: collect(ws) };
}

function waitOpen(ws: WebSocket): Promise<void> {
  if (ws.readyState === WebSocket.OPEN) return Promise.resolve();
  return new Promise((resolve, reject) => {
    ws.addEventListener("open", () => resolve(), { once: true });
    ws.addEventListener("error", () => reject(new Error("WS connection error")), { once: true });
  });
}

beforeAll(() => {
  app = buildApp();
  app.listen(0);
  port = app.server?.port ?? 0;
});

afterAll(() => {
  app.stop();
});

beforeEach(() => {
  _resetAgentStoreForTests();
});

afterEach(() => {
  while (openSockets.length) {
    try {
      openSockets.pop()?.close();
    } catch {
      // ignore
    }
  }
});

describe(`WS ${API}/agents/:id/react`, () => {
  test("sends a results-free snapshot frame on connect", async () => {
    const id = await createAgent();
    const { ws, messages } = connect(id);
    await waitOpen(ws);

    const snapshot = await messages.waitFor(m => m.type === "WsServerSnapshotEvent");
    expect(snapshot.state).toBe("AVAILABLE");
    expect(Array.isArray(snapshot.steps)).toBe(true);
    expect(typeof snapshot.headId).toBe("string");
    // Results are pulled on demand, never pushed on the snapshot.
    expect("operatorResults" in snapshot).toBe(false);
  });

  test("errors and closes when connecting to an unknown agent", async () => {
    const { messages } = connect("agent-does-not-exist");
    const err = await messages.waitFor(m => m.type === "WsServerErrorEvent");
    expect(err.error).toBe("Agent not found");
  });

  test("a stop command broadcasts a STOPPING status frame", async () => {
    const id = await createAgent();
    const { ws, messages } = connect(id);
    await waitOpen(ws);
    await messages.waitFor(m => m.type === "WsServerSnapshotEvent");

    ws.send(JSON.stringify({ type: "WsClientStopCommand" }));

    const status = await messages.waitFor(m => m.type === "WsServerStatusEvent");
    expect(status.state).toBe("STOPPING");
  });

  test("a prompt with empty content yields an error frame", async () => {
    const id = await createAgent();
    const { ws, messages } = connect(id);
    await waitOpen(ws);
    await messages.waitFor(m => m.type === "WsServerSnapshotEvent");

    ws.send(JSON.stringify({ type: "WsClientPromptCommand", content: "" }));

    const err = await messages.waitFor(m => m.type === "WsServerErrorEvent");
    expect(err.error).toBe("Message content is required");
  });

  test("a malformed (non-JSON) frame yields an error frame", async () => {
    const id = await createAgent();
    const { ws, messages } = connect(id);
    await waitOpen(ws);
    await messages.waitFor(m => m.type === "WsServerSnapshotEvent");

    ws.send("this is not json");

    const err = await messages.waitFor(m => m.type === "WsServerErrorEvent");
    expect(err.error).toBe("Invalid message format");
  });

  test("an unknown message type yields an error frame", async () => {
    const id = await createAgent();
    const { ws, messages } = connect(id);
    await waitOpen(ws);
    await messages.waitFor(m => m.type === "WsServerSnapshotEvent");

    ws.send(JSON.stringify({ type: "bogus" }));

    const err = await messages.waitFor(m => m.type === "WsServerErrorEvent");
    expect(err.error).toBe("Unknown message type: bogus");
  });

  test("a prompt run streams GENERATING -> step -> resting status (no result frames)", async () => {
    const id = await createAgent();

    // Stub the agent's run so no live LLM is needed: emit one ending step via
    // the registered step callback, then return.
    const agent = _getAgentForTests(id)!;
    (agent as any).sendMessage = async function (this: any) {
      this.stepCallback?.({
        id: "step-1",
        parentId: "init",
        messageId: "m1",
        stepId: 1,
        timestamp: 0,
        role: "agent",
        content: "done",
        isBegin: true,
        isEnd: true,
      });
      return {
        response: "done",
        messages: [],
        usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
        stopped: false,
      };
    };
    // The server re-broadcasts the final step (with isEnd) after the run.
    (agent as any).getReActSteps = () => [
      {
        id: "step-1",
        parentId: "init",
        messageId: "m1",
        stepId: 1,
        timestamp: 0,
        role: "agent",
        content: "done",
        isBegin: true,
        isEnd: true,
      },
    ];

    const { ws, messages } = connect(id);
    await waitOpen(ws);
    await messages.waitFor(m => m.type === "WsServerSnapshotEvent");

    ws.send(JSON.stringify({ type: "WsClientPromptCommand", content: "hello" }));

    const generating = await messages.waitFor(m => m.type === "WsServerStatusEvent" && m.state === "GENERATING");
    expect(generating.state).toBe("GENERATING");

    const step = await messages.waitFor(m => m.type === "WsServerStepEvent");
    expect(step.step.content).toBe("done");
    expect("operatorResults" in step).toBe(false);

    const resting = await messages.waitFor(m => m.type === "WsServerStatusEvent" && m.state === "AVAILABLE");
    expect(resting.state).toBe("AVAILABLE");
  });

  test("a failed run emits an error frame and still returns to a resting status", async () => {
    const id = await createAgent();

    const agent = _getAgentForTests(id)!;
    (agent as any).sendMessage = async function () {
      throw new Error("boom");
    };

    const { ws, messages } = connect(id);
    await waitOpen(ws);
    await messages.waitFor(m => m.type === "WsServerSnapshotEvent");

    ws.send(JSON.stringify({ type: "WsClientPromptCommand", content: "hello" }));

    await messages.waitFor(m => m.type === "WsServerStatusEvent" && m.state === "GENERATING");

    const err = await messages.waitFor(m => m.type === "WsServerErrorEvent");
    expect(err.error).toBe("boom");

    // The end-of-run status frame must still fire after a failure, so the client
    // is not left stuck on GENERATING.
    const resting = await messages.waitFor(m => m.type === "WsServerStatusEvent" && m.state === "AVAILABLE");
    expect(resting.state).toBe("AVAILABLE");
  });

  test("a message for an agent that no longer exists yields an error frame", async () => {
    const id = await createAgent();
    const { ws, messages } = connect(id);
    await waitOpen(ws);
    await messages.waitFor(m => m.type === "WsServerSnapshotEvent");

    // Drop the agent while the socket stays open; the message handler re-looks it up.
    _resetAgentStoreForTests();
    ws.send(JSON.stringify({ type: "WsClientPromptCommand", content: "hello" }));

    const err = await messages.waitFor(m => m.type === "WsServerErrorEvent");
    expect(err.error).toBe("Agent not found");
  });

  test("runs the close handler when the client disconnects", async () => {
    const id = await createAgent();
    const { ws, messages } = connect(id);
    await waitOpen(ws);
    await messages.waitFor(m => m.type === "WsServerSnapshotEvent");

    const closed = new Promise<void>(resolve => ws.addEventListener("close", () => resolve(), { once: true }));
    ws.close();
    await closed;
    // Let the server process the disconnect (its close handler runs here).
    await new Promise(resolve => setTimeout(resolve, 50));

    expect(ws.readyState).toBe(WebSocket.CLOSED);
  });
});

// Review mode: the agent holds a run's edits as a pending review until a client accepts or
// rejects it. Seeding goes through the agent's internals (as the prompt tests above stub
// `sendMessage`), so these exercise the frames, not the review bookkeeping covered in
// texera-agent.spec.ts.
describe(`WS ${API}/agents/:id/react review mode`, () => {
  const content = (...ids: string[]) => ({
    operators: ids.map(id => ({
      operatorID: id,
      operatorType: "CSVFileScan",
      operatorVersion: "1.0",
      operatorProperties: {},
      inputPorts: [],
      outputPorts: [{ portID: "output-0" }],
      showAdvanced: false,
    })),
    links: [],
    operatorPositions: {},
    commentBoxes: [],
    settings: { dataTransferBatchSize: 400 },
  });

  /** Puts the agent in review mode with `op1` deleted and awaiting review. */
  function seedPendingReview(agent: any): void {
    agent.updateSettings({ editApprovalMode: "review" });
    const baseline = content("op1");
    const proposed = content();
    agent.getWorkflowState().setWorkflowContent(structuredClone(proposed));
    agent.reviewBaseline = baseline;
    agent.reviewMessageIds = ["m1"];
    agent.pendingReview = { baseline, proposed, messageIds: ["m1"] };
  }

  /** Replaces the run with one that ends having produced `after` (or nothing). */
  function stubRun(agent: any, after: (agent: any) => void = () => {}): void {
    agent.sendMessage = async function () {
      after(agent);
      return { response: "", messages: [], usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 }, stopped: false };
    };
  }

  async function connected(id: string) {
    const conn = connect(id);
    await waitOpen(conn.ws);
    await conn.messages.waitFor(m => m.type === "WsServerSnapshotEvent");
    return conn;
  }

  const send = (ws: WebSocket, type: string) => ws.send(JSON.stringify({ type }));
  const isReview = (m: any) => m.type === "WsServerReviewEvent";

  test("the snapshot carries no review by default and the pending review once there is one", async () => {
    const id = await createAgent();
    const first = await connected(id);
    const plain = first.messages.frames().find(m => m.type === "WsServerSnapshotEvent");
    expect(plain.pendingReview).toBeNull();

    seedPendingReview(_getAgentForTests(id));
    const second = await connected(id);

    const snapshot = second.messages.frames().find(m => m.type === "WsServerSnapshotEvent");
    expect(snapshot.pendingReview.baseline.operators.map((o: any) => o.operatorID)).toEqual(["op1"]);
    expect(snapshot.pendingReview.messageIds).toEqual(["m1"]);
  });

  test("the agent list says which agents have a review pending, so a reloaded page can reopen them", async () => {
    const id = await createAgent();
    const listed = async () => {
      const res = await app.handle(new Request(`http://localhost${API}/agents`));
      const body = (await res.json()) as { agents: { id: string; hasPendingReview: boolean }[] };
      return body.agents.find(a => a.id === id)!.hasPendingReview;
    };
    expect(await listed()).toBe(false);

    seedPendingReview(_getAgentForTests(id));

    expect(await listed()).toBe(true);
  });

  test("a run in review mode ends with a review frame, sent before the resting status", async () => {
    const id = await createAgent();
    const agent = _getAgentForTests(id)!;
    agent.updateSettings({ editApprovalMode: "review" });
    stubRun(agent, seedPendingReview);
    const { ws, messages } = await connected(id);

    ws.send(JSON.stringify({ type: "WsClientPromptCommand", content: "delete op1" }));
    await messages.waitFor(m => m.type === "WsServerStatusEvent" && m.state === "AVAILABLE");

    const frames = messages.frames();
    const reviewAt = frames.findIndex(isReview);
    const restAt = frames.findIndex(m => m.type === "WsServerStatusEvent" && m.state === "AVAILABLE");
    expect(reviewAt).toBeGreaterThan(-1);
    expect(reviewAt).toBeLessThan(restAt);
    expect(frames[reviewAt].pendingReview.proposed.operators).toEqual([]);
  });

  test("a run in review mode that changed nothing sends a null review", async () => {
    const id = await createAgent();
    const agent = _getAgentForTests(id)!;
    agent.updateSettings({ editApprovalMode: "review" });
    stubRun(agent);
    const { ws, messages } = await connected(id);

    ws.send(JSON.stringify({ type: "WsClientPromptCommand", content: "just look" }));

    const review = await messages.waitFor(isReview);
    expect(review.pendingReview).toBeNull();
  });

  test("a run in auto mode sends no review frame", async () => {
    const id = await createAgent();
    stubRun(_getAgentForTests(id)!);
    const { ws, messages } = await connected(id);

    ws.send(JSON.stringify({ type: "WsClientPromptCommand", content: "hello" }));
    await messages.waitFor(m => m.type === "WsServerStatusEvent" && m.state === "AVAILABLE");

    expect(messages.frames().some(isReview)).toBe(false);
  });

  test("accept clears the review for every connected client and keeps the edits", async () => {
    const id = await createAgent();
    const agent = _getAgentForTests(id)!;
    seedPendingReview(agent);
    const a = await connected(id);
    const b = await connected(id);

    send(a.ws, "WsClientAcceptReviewCommand");

    for (const client of [a, b]) {
      const review = await client.messages.waitFor(isReview);
      expect(review.pendingReview).toBeNull();
      expect(review.workflowContent).toBeUndefined();
    }
    expect(agent.getPendingReview()).toBeNull();
    expect(agent.getWorkflowState().getAllOperators()).toEqual([]);
  });

  test("reject restores the baseline and sends it to every connected client", async () => {
    const id = await createAgent();
    const agent = _getAgentForTests(id)!;
    seedPendingReview(agent);
    const a = await connected(id);
    const b = await connected(id);

    send(b.ws, "WsClientRejectReviewCommand");

    for (const client of [a, b]) {
      const review = await client.messages.waitFor(isReview);
      expect(review.pendingReview).toBeNull();
      expect(review.workflowContent.operators.map((o: any) => o.operatorID)).toEqual(["op1"]);
    }
    expect(
      agent
        .getWorkflowState()
        .getAllOperators()
        .map(o => o.operatorID)
    ).toEqual(["op1"]);
  });

  test.each(["WsClientAcceptReviewCommand", "WsClientRejectReviewCommand"])(
    "%s with nothing pending yields an error frame and no review frame",
    async type => {
      const id = await createAgent();
      const { ws, messages } = await connected(id);

      send(ws, type);

      const err = await messages.waitFor(m => m.type === "WsServerErrorEvent");
      expect(err.error).toBe("No pending review");
      expect(messages.frames().some(isReview)).toBe(false);
    }
  );

  test("a second accept after the review was resolved is an error for that client only", async () => {
    const id = await createAgent();
    seedPendingReview(_getAgentForTests(id));
    const { ws, messages } = await connected(id);

    send(ws, "WsClientAcceptReviewCommand");
    await messages.waitFor(isReview);
    send(ws, "WsClientAcceptReviewCommand");

    const err = await messages.waitFor(m => m.type === "WsServerErrorEvent");
    expect(err.error).toBe("No pending review");
  });

  test.each(["WsClientAcceptReviewCommand", "WsClientRejectReviewCommand"])(
    "%s while a run is in flight is refused and leaves the review pending",
    async type => {
      const id = await createAgent();
      const agent = _getAgentForTests(id)!;
      seedPendingReview(agent);
      // What sendMessage holds for the whole run.
      (agent as any).abortController = new AbortController();
      const { ws, messages } = await connected(id);

      send(ws, type);

      const err = await messages.waitFor(m => m.type === "WsServerErrorEvent");
      expect(err.error).toBe("Cannot resolve a review while the agent is running");
      expect(agent.getPendingReview()).not.toBeNull();
      expect(agent.getWorkflowState().getAllOperators()).toEqual([]);
    }
  );

  test("switching the agent to auto over HTTP resolves the review for connected clients", async () => {
    const id = await createAgent();
    seedPendingReview(_getAgentForTests(id));
    const { messages } = await connected(id);

    await app.handle(
      new Request(`http://localhost${API}/agents/${id}/settings`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ editApprovalMode: "auto" }),
      })
    );

    const review = await messages.waitFor(isReview);
    expect(review.pendingReview).toBeNull();
  });

  test("a settings change that keeps review mode sends no review frame", async () => {
    const id = await createAgent();
    seedPendingReview(_getAgentForTests(id));
    const { messages } = await connected(id);

    await app.handle(
      new Request(`http://localhost${API}/agents/${id}/settings`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ maxSteps: 5 }),
      })
    );
    await new Promise(resolve => setTimeout(resolve, 50));

    expect(messages.frames().some(isReview)).toBe(false);
  });

  test("clearing the history over HTTP resolves the review for connected clients", async () => {
    const id = await createAgent();
    seedPendingReview(_getAgentForTests(id));
    const { messages } = await connected(id);

    await app.handle(new Request(`http://localhost${API}/agents/${id}/clear`, { method: "POST" }));

    const review = await messages.waitFor(isReview);
    expect(review.pendingReview).toBeNull();
  });
});

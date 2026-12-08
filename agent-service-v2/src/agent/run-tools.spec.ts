import { describe, expect, it } from "vitest";
import type { ToolSet } from "ai";
import { fakeRun, fakeRunPort, operator, workflow } from "./fixtures";
import { createRunToolkit, RUN_REASON_TEXT } from "./run-tools";

const options = { toolCallId: "call", messages: [] as never[], context: {} };

function setup(outcome?: Parameters<typeof fakeRunPort>[0], opts: { hasDraft?: boolean } = {}) {
  const port = fakeRunPort(outcome);
  const content = workflow([operator("op-1"), operator("op-2")]);
  const created: unknown[] = [];
  const kit = createRunToolkit({
    runs: port.port,
    wid: 7,
    chatId: "chat-1",
    turnId: "t1",
    agent: { handle: "texera", name: "Texera" },
    requestedBy: { uid: 1, name: "alice" },
    token: "tok",
    threadRootId: "root-1",
    replyId: "reply-1",
    cuid: 42,
    live: async () => content,
    hasDraft: () => opts.hasDraft ?? false,
    onRun: r => created.push(r.id),
  });
  const run = async (input: unknown) =>
    (kit.tools as ToolSet).runWorkflow.execute!(input as never, options) as Promise<Record<string, unknown>>;
  return { port, content, kit, run, created };
}

describe("runWorkflow tool", () => {
  it("a run waiting for approval tells the model to wait, and sets the run id", async () => {
    const s = setup({ ok: true, run: fakeRun({ number: 3, status: "pending_approval" }) });
    const out = await s.run({ reason: "check the join" });
    expect(out).toMatchObject({ ok: true, runId: "run-1", number: 3, status: "pending_approval" });
    expect(String(out.message)).toContain("Waiting for a teammate to approve run #3");
    expect(out.step).toEqual({ label: "Asked to run the workflow", operatorIds: [] });
    expect(s.created).toEqual(["run-1"]);
  });

  it("a queued run says it started and that results come in a follow-up", async () => {
    const s = setup({ ok: true, run: fakeRun({ number: 4, status: "queued" }) });
    const out = await s.run({ reason: "go" });
    expect(String(out.message)).toBe("Run #4 started; you will get the results in a follow-up.");
    expect(out.step).toEqual({ label: "Started run #4", operatorIds: [] });
  });

  it("passes the live content, the cuid, the thread and the reply to the port", async () => {
    const s = setup({ ok: true, run: fakeRun() });
    await s.run({ reason: "go", targetOperatorIds: ["op-2"] });
    expect(s.port.requests).toHaveLength(1);
    const req = s.port.requests[0];
    expect(req).toMatchObject({
      wid: 7,
      chatId: "chat-1",
      turnId: "t1",
      messageId: "reply-1",
      threadRootId: "root-1",
      cuid: 42,
      token: "tok",
      reason: "go",
      targetOperatorIds: ["op-2"],
      requestedBy: { uid: 1, name: "alice" },
    });
    expect(req.content).toEqual(s.content);
  });

  it("with pending proposed edits, the output reminds the model the run uses the canvas", async () => {
    const s = setup({ ok: true, run: fakeRun() }, { hasDraft: true });
    const out = await s.run({ reason: "go" });
    expect(String(out.message)).toContain("not your proposed changes");
  });

  it("maps each refusal to a plain-words error", async () => {
    for (const reason of ["no_computing_unit", "run_disabled", "too_many_runs", "empty_workflow"] as const) {
      const s = setup({ ok: false, reason, message: "server text" });
      expect(await s.run({ reason: "go" })).toEqual({ error: RUN_REASON_TEXT[reason] });
      expect(s.created).toEqual([]);
    }
    expect(RUN_REASON_TEXT.no_computing_unit).toContain("run toolbar");
  });

  it("an unknown target operator is a tool error and nothing is requested", async () => {
    const s = setup({ ok: true, run: fakeRun() });
    expect(await s.run({ reason: "go", targetOperatorIds: ["ghost"] })).toEqual({
      error: "No operator ghost in this workflow.",
    });
    expect(s.port.requests).toEqual([]);
  });

  it("step labels: asked, started, and the error case", () => {
    const s = setup();
    expect(s.kit.describeCall("runWorkflow", {}).label).toBe("Asking to run the workflow");
    expect(s.kit.describeResult("runWorkflow", {}, { error: "x" }).label).toBe("Could not run the workflow");
  });
});

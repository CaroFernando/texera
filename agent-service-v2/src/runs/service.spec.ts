import { describe, expect, it } from "vitest";
import { operator, workflow } from "../collab/fixtures";
import type { CollabState } from "../collab/server";
import { BEN_TOKEN, MSG_ID, requestOf, runHarness, WID, ANA, ANA_TOKEN, OK_OUTCOME } from "./testkit";
import { NO_WAREHOUSE_MESSAGE, RunError } from "./service";
import type { RunOutcome } from "./executor";

async function errorOf(p: Promise<unknown>, status: number): Promise<RunError> {
  try {
    await p;
  } catch (err) {
    expect(err).toBeInstanceOf(RunError);
    expect((err as RunError).status).toBe(status);
    return err as RunError;
  }
  throw new Error(`expected ${status}`);
}

const deferred = <T>() => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>(r => (resolve = r));
  return { promise, resolve };
};

describe("run service: requests", () => {
  it("run = off refuses the request", async () => {
    const h = runHarness();
    h.settings.run = "off";
    const r = await h.service.request(requestOf(h));
    expect(r).toMatchObject({ ok: false, reason: "run_disabled" });
    expect(h.exec.calls).toHaveLength(0);
  });

  it("an empty workflow is refused", async () => {
    const h = runHarness();
    const r = await h.service.request(requestOf(h, { content: { ...h.texera.state.content, operators: [] } }));
    expect(r).toMatchObject({ ok: false, reason: "empty_workflow" });
  });

  it("the default 'ask' setting waits for approval, attaches the card and announces the run", async () => {
    const h = runHarness();
    const r = await h.service.request(requestOf(h));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.run).toMatchObject({ status: "pending_approval", cuid: 7, reason: "check the counts" });
    expect(h.exec.calls).toHaveLength(0);
    expect(h.attached).toEqual([{ messageId: MSG_ID, runId: r.run.id }]);
    expect(h.frames).toContainEqual(expect.objectContaining({ type: "run.created" }));
  });

  it("'auto' starts at once for a writer: queued, running, completed, with the terminal operators as targets", async () => {
    const h = runHarness();
    h.settings.run = "auto";
    const r = await h.service.request(requestOf(h, { threadRootId: "root-1" }));
    if (!r.ok) throw new Error("expected ok");
    await h.service.idle();
    const run = await h.service.get(ANA, ANA_TOKEN, r.run.id);
    expect(run).toMatchObject({ status: "completed", operators: OK_OUTCOME.operators });
    expect(h.exec.calls).toHaveLength(1);
    expect(h.exec.calls[0].input.targetOperatorIds.sort()).toEqual(["a", "b"]);
    expect(h.exec.calls[0].token).toBe(ANA_TOKEN);
    expect(h.endedHandlers).toEqual([{ status: "completed", threadRootId: "root-1", token: ANA_TOKEN }]);
    const statuses = h.frames
      .filter(f => f.type === "run.updated")
      .map(f => (f as { run: { status: string } }).run.status);
    expect(statuses).toEqual(["running", "completed"]);
  });

  it("'auto' still needs approval for a read-only requester", async () => {
    const h = runHarness();
    h.settings.run = "auto";
    const r = await h.service.request(requestOf(h, { token: BEN_TOKEN, requestedBy: { uid: 2, name: "Ben" } }));
    expect(r.ok && r.run.status).toBe("pending_approval");
    expect(h.exec.calls).toHaveLength(0);
  });

  it("runMaxPerTurn limits the runs of one agent turn", async () => {
    const h = runHarness();
    h.settings.runMaxPerTurn = 1;
    expect((await h.service.request(requestOf(h))).ok).toBe(true);
    expect(await h.service.request(requestOf(h))).toMatchObject({ ok: false, reason: "too_many_runs" });
  });

  it("no running computing unit is a 'no_computing_unit' refusal", async () => {
    const h = runHarness({ cuid: null });
    expect(await h.service.request(requestOf(h))).toMatchObject({ ok: false, reason: "no_computing_unit" });
  });

  it("the cuid from the trigger message is used when given", async () => {
    const h = runHarness();
    const r = await h.service.request(requestOf(h, { cuid: 42 }));
    expect(r.ok && r.run.cuid).toBe(42);
  });
});

describe("run service: decisions and cancel", () => {
  it("approve: a writer approves, the run executes with the approver's token and records who decided", async () => {
    const h = runHarness();
    const r = await h.service.request(requestOf(h));
    if (!r.ok) throw new Error("expected ok");
    await errorOf(
      h.service.approve({ uid: 2, name: "Ben", email: "ben@example.com", role: "REGULAR" }, BEN_TOKEN, r.run.id),
      403,
    );
    const done = await h.service.approve(ANA, ANA_TOKEN, r.run.id);
    expect(done.decidedBy).toEqual({ uid: ANA.uid, name: ANA.name });
    await h.service.idle();
    expect((await h.service.get(ANA, ANA_TOKEN, r.run.id)).status).toBe("completed");
    expect(h.exec.calls[0].token).toBe(ANA_TOKEN);
    await errorOf(h.service.approve(ANA, ANA_TOKEN, r.run.id), 409);
  });

  it("deny: the run is denied, never executes, and a second decision is 409", async () => {
    const h = runHarness();
    const r = await h.service.request(requestOf(h));
    if (!r.ok) throw new Error("expected ok");
    const denied = await h.service.deny(ANA, ANA_TOKEN, r.run.id);
    expect(denied.status).toBe("denied");
    await h.service.idle();
    expect(h.exec.calls).toHaveLength(0);
    await errorOf(h.service.deny(ANA, ANA_TOKEN, r.run.id), 409);
  });

  it("cancel a pending run: it is cancelled and never executes", async () => {
    const h = runHarness();
    const r = await h.service.request(requestOf(h));
    if (!r.ok) throw new Error("expected ok");
    expect((await h.service.cancel(ANA, ANA_TOKEN, r.run.id)).status).toBe("cancelled");
    await h.service.idle();
    expect(h.exec.calls).toHaveLength(0);
  });

  it("cancel a running run aborts the executor's signal and ends it as cancelled", async () => {
    const h = runHarness({
      executor: (_input, signal) =>
        new Promise<RunOutcome>(resolve => {
          signal?.addEventListener("abort", () =>
            resolve({ status: "failed", operators: {}, results: {}, errors: ["Cancelled"] }),
          );
        }),
    });
    h.settings.run = "auto";
    const r = await h.service.request(requestOf(h));
    if (!r.ok) throw new Error("expected ok");
    await new Promise(res => setTimeout(res, 10));
    expect((await h.service.get(ANA, ANA_TOKEN, r.run.id)).status).toBe("running");
    await h.service.cancel(ANA, ANA_TOKEN, r.run.id);
    await h.service.idle();
    expect((await h.service.get(ANA, ANA_TOKEN, r.run.id)).status).toBe("cancelled");
    expect(h.endedHandlers).toHaveLength(0);
  });

  it("cancelling a finished run is 409", async () => {
    const h = runHarness();
    h.settings.run = "auto";
    const r = await h.service.request(requestOf(h));
    if (!r.ok) throw new Error("expected ok");
    await h.service.idle();
    await errorOf(h.service.cancel(ANA, ANA_TOKEN, r.run.id), 409);
  });
});

describe("run service: queue, outcomes, results", () => {
  it("one run at a time per workflow: the second waits for the first to end", async () => {
    const first = deferred<RunOutcome>();
    let call = 0;
    const h = runHarness({
      executor: () => {
        call++;
        return call === 1 ? first.promise : Promise.resolve(structuredClone(OK_OUTCOME));
      },
    });
    h.settings.run = "auto";
    await h.service.request(requestOf(h));
    const second = await h.service.request(requestOf(h));
    await new Promise(res => setTimeout(res, 10));
    expect(h.exec.calls).toHaveLength(1);
    first.resolve(structuredClone(OK_OUTCOME));
    await h.service.idle();
    expect(h.exec.calls).toHaveLength(2);
    if (second.ok) expect((await h.service.get(ANA, ANA_TOKEN, second.run.id)).status).toBe("completed");
  });

  it("timeouts and failures are stored with their status, and both end the run for the agent", async () => {
    const h = runHarness({
      executor: async () => ({
        status: "timed_out",
        operators: {},
        results: {},
        errors: ["Timeout after 300 seconds"],
      }),
    });
    h.settings.run = "auto";
    const r = await h.service.request(requestOf(h));
    await h.service.idle();
    if (!r.ok) throw new Error("expected ok");
    const run = await h.service.get(ANA, ANA_TOKEN, r.run.id);
    expect(run).toMatchObject({ status: "timed_out", errors: ["Timeout after 300 seconds"] });
    expect(h.endedHandlers.map(e => e.status)).toEqual(["timed_out"]);
  });

  it("an executor that throws ends the run as failed instead of hanging the queue", async () => {
    const h = runHarness({
      executor: async () => {
        throw new Error("boom");
      },
    });
    h.settings.run = "auto";
    const r = await h.service.request(requestOf(h));
    await h.service.idle();
    if (!r.ok) throw new Error("expected ok");
    expect((await h.service.get(ANA, ANA_TOKEN, r.run.id)).status).toBe("failed");
  });

  it("result returns the stored rows of an operator; an operator without a result is 404", async () => {
    const h = runHarness();
    h.settings.run = "auto";
    const r = await h.service.request(requestOf(h));
    await h.service.idle();
    if (!r.ok) throw new Error("expected ok");
    const result = await h.service.result(ANA, ANA_TOKEN, r.run.id, "a");
    expect(result).toEqual({
      operatorId: "a",
      resultMode: "table",
      rows: [{ x: 1 }, { x: 2 }, { x: 3 }],
      totalRowCount: 3,
      truncated: false,
    });
    await errorOf(h.service.result(ANA, ANA_TOKEN, r.run.id, "b"), 404);
  });

  it("list returns the workflow's runs newest first", async () => {
    const h = runHarness();
    await h.service.request(requestOf(h));
    await h.service.request(requestOf(h));
    const runs = await h.service.list(ANA, ANA_TOKEN, WID);
    expect(runs.map(r => r.number)).toEqual([2, 1]);
  });

  it("a user Texera does not let read the workflow gets 403", async () => {
    const h = runHarness();
    h.texera.state.deniedTokens.add("token-nobody");
    await expect(h.service.list(ANA, "token-nobody", WID)).rejects.toMatchObject({ status: 403 });
  });

  it("sweepInterrupted fails the queued and running runs left from before a restart", async () => {
    const h = runHarness();
    const r = await h.service.request(requestOf(h));
    if (!r.ok) throw new Error("expected ok");
    await h.repo.updateRun(r.run.id, { status: "running" });
    expect(await h.service.sweepInterrupted()).toBe(1);
    const run = await h.service.get(ANA, ANA_TOKEN, r.run.id);
    expect(run).toMatchObject({ status: "failed", errors: ["interrupted"] });
  });
});

describe("run service: warehouse", () => {
  it("with a warehouse-enabled deployment the run carries the caller's first warehouse id", async () => {
    const h = runHarness({ warehouse: async () => ({ enabled: true, whid: 5 }) });
    h.settings.run = "auto";
    await h.service.request(requestOf(h));
    await h.service.idle();
    expect(h.exec.calls[0].input.warehouseId).toBe(5);
  });

  it("with warehouses disabled no warehouse id is sent", async () => {
    const h = runHarness({ warehouse: async () => ({ enabled: false, whid: null }) });
    h.settings.run = "auto";
    await h.service.request(requestOf(h));
    await h.service.idle();
    expect(h.exec.calls[0].input.warehouseId).toBeUndefined();
  });

  it("enabled but no warehouse fails the run with the clear message, without executing, and tells the agent", async () => {
    const h = runHarness({ warehouse: async () => ({ enabled: true, whid: null }) });
    h.settings.run = "auto";
    const r = await h.service.request(requestOf(h));
    await h.service.idle();
    if (!r.ok) throw new Error("expected ok");
    const run = await h.service.get(ANA, ANA_TOKEN, r.run.id);
    expect(run).toMatchObject({ status: "failed", errors: [NO_WAREHOUSE_MESSAGE] });
    expect(NO_WAREHOUSE_MESSAGE).toBe("No warehouse: create one in Texera before running");
    expect(h.exec.calls).toHaveLength(0);
    expect(h.endedHandlers.map(e => e.status)).toEqual(["failed"]);
  });

  it("a warehouse status that cannot be read fails the run without executing", async () => {
    const h = runHarness({
      warehouse: async () => {
        throw new Error("down");
      },
    });
    h.settings.run = "auto";
    const r = await h.service.request(requestOf(h));
    await h.service.idle();
    if (!r.ok) throw new Error("expected ok");
    expect(await h.service.get(ANA, ANA_TOKEN, r.run.id)).toMatchObject({
      status: "failed",
      errors: ["The warehouse status could not be read; try again"],
    });
    expect(h.exec.calls).toHaveLength(0);
  });
});

describe("run service: review round 1", () => {
  it("cancel needs write access: a read-only user is refused with 403", async () => {
    const h = runHarness();
    const r = await h.service.request(requestOf(h));
    if (!r.ok) throw new Error("expected ok");
    await errorOf(h.service.cancel(ANA, BEN_TOKEN, r.run.id), 403);
    expect((await h.service.get(ANA, ANA_TOKEN, r.run.id)).status).toBe("pending_approval");
  });

  it("approve rebuilds the plan from the workflow as it is now and drops targets that no longer exist", async () => {
    const h = runHarness();
    const r = await h.service.request(requestOf(h, { targetOperatorIds: ["a", "b"] }));
    if (!r.ok) throw new Error("expected ok");
    h.texera.state.content.operators = h.texera.state.content.operators.filter(o => o.operatorID !== "b");
    h.texera.state.content.operators.push(operator("c"));
    await h.service.approve(ANA, ANA_TOKEN, r.run.id);
    await h.service.idle();
    const input = h.exec.calls[0].input;
    expect(input.logicalPlan.operators.map(o => o.operatorID).sort()).toEqual(["a", "c"]);
    expect(input.targetOperatorIds).toEqual(["a"]);
  });

  it("approve prefers the live room content over Texera's copy", async () => {
    const live = workflow({ operators: [operator("live")] });
    const rooms = new Map([["wf:42", { latestContent: live }]]) as unknown as CollabState["rooms"];
    const h = runHarness({ collabState: { rooms } });
    const r = await h.service.request(requestOf(h));
    if (!r.ok) throw new Error("expected ok");
    await h.service.approve(ANA, ANA_TOKEN, r.run.id);
    await h.service.idle();
    expect(h.exec.calls[0].input.logicalPlan.operators.map(o => o.operatorID)).toEqual(["live"]);
  });

  it("approve switches to the approver's own unit when the stored one is not theirs", async () => {
    const h = runHarness({ cuid: 7 });
    const r = await h.service.request(requestOf(h));
    if (!r.ok) throw new Error("expected ok");
    h.cu.usable = [9];
    const approved = await h.service.approve(ANA, ANA_TOKEN, r.run.id);
    expect(approved.cuid).toBe(9);
    await h.service.idle();
    expect(h.exec.calls[0].input.cuid).toBe(9);
  });

  it("approve is 409 when the approver has no running unit at all", async () => {
    const h = runHarness({ cuid: 7 });
    const r = await h.service.request(requestOf(h));
    if (!r.ok) throw new Error("expected ok");
    h.cu.usable = [];
    const err = await errorOf(h.service.approve(ANA, ANA_TOKEN, r.run.id), 409);
    expect(err.message).toContain("No running computing unit");
    expect((await h.service.get(ANA, ANA_TOKEN, r.run.id)).status).toBe("pending_approval");
  });
});

describe("run service: approver policy, retries, retention", () => {
  const CY = { uid: 3, name: "Cy", email: "cy@example.com", role: "REGULAR" };
  const DEE = { uid: 4, name: "Dee", email: "dee@example.com", role: "REGULAR" };

  it("with proposalApprover=requester only the requester or the workflow owner approves or denies", async () => {
    const h = runHarness();
    h.settings.proposalApprover = "requester";
    h.texera.state.ownerName = CY.name;
    h.texera.state.readonlyTokens.delete("token-cy");
    h.texera.state.readonlyTokens.delete("token-dee");
    const first = await h.service.request(requestOf(h));
    if (!first.ok) throw new Error("expected ok");
    await errorOf(h.service.approve(DEE, "token-dee", first.run.id), 403);
    await errorOf(h.service.deny(DEE, "token-dee", first.run.id), 403);
    expect((await h.service.approve(CY, "token-cy", first.run.id)).decidedBy).toEqual({ uid: CY.uid, name: CY.name });

    const second = await h.service.request(requestOf(h));
    if (!second.ok) throw new Error("expected ok");
    expect((await h.service.deny(CY, "token-cy", second.run.id)).status).toBe("denied");
  });

  it("a failed write of the run's end is retried with the status only, so the run is not left running", async () => {
    const h = runHarness();
    h.settings.run = "auto";
    const original = h.repo.updateRun.bind(h.repo);
    let failures = 1;
    h.repo.updateRun = async (id, patch) => {
      if (patch.operators !== undefined && failures-- > 0) throw new Error("db down");
      return original(id, patch);
    };
    const r = await h.service.request(requestOf(h));
    await h.service.idle();
    if (!r.ok) throw new Error("expected ok");
    expect((await h.service.get(ANA, ANA_TOKEN, r.run.id)).status).toBe("completed");
  });

  it("purgeOldResults clears results of old runs only; the run row stays", async () => {
    const h = runHarness();
    h.settings.run = "auto";
    const r = await h.service.request(requestOf(h));
    await h.service.idle();
    if (!r.ok) throw new Error("expected ok");
    expect(await h.service.purgeOldResults()).toBe(0);
    expect((await h.service.result(ANA, ANA_TOKEN, r.run.id, "a")).rows.length).toBe(3);
    // Eight days later the results are past the retention window.
    expect(await h.repo.clearResultsEndedBefore(new Date(Date.now() + 8 * 24 * 60 * 60 * 1000))).toBe(1);
    await errorOf(h.service.result(ANA, ANA_TOKEN, r.run.id, "a"), 404);
    expect((await h.service.get(ANA, ANA_TOKEN, r.run.id)).status).toBe("completed");
  });
});

describe("run service: conditional decisions", () => {
  it("two parallel approves: one wins and executes once, the other is 409 and announces nothing", async () => {
    const h = runHarness();
    const r = await h.service.request(requestOf(h));
    if (!r.ok) throw new Error("expected ok");
    const results = await Promise.allSettled([
      h.service.approve(ANA, ANA_TOKEN, r.run.id),
      h.service.approve(ANA, ANA_TOKEN, r.run.id),
    ]);
    const won = results.filter(x => x.status === "fulfilled");
    const lost = results.filter((x): x is PromiseRejectedResult => x.status === "rejected");
    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(1);
    expect((lost[0].reason as RunError).status).toBe(409);
    await h.service.idle();
    expect(h.exec.calls).toHaveLength(1);
    const queuedFrames = h.frames.filter(
      f => f.type === "run.updated" && (f as { run: { status: string } }).run.status === "queued",
    );
    expect(queuedFrames).toHaveLength(1);
  });

  it("approve racing deny: exactly one decision is stored", async () => {
    const h = runHarness();
    const r = await h.service.request(requestOf(h));
    if (!r.ok) throw new Error("expected ok");
    const results = await Promise.allSettled([
      h.service.approve(ANA, ANA_TOKEN, r.run.id),
      h.service.deny(ANA, ANA_TOKEN, r.run.id),
    ]);
    expect(results.filter(x => x.status === "fulfilled")).toHaveLength(1);
    await h.service.idle();
    const status = (await h.service.get(ANA, ANA_TOKEN, r.run.id)).status;
    expect(h.exec.calls).toHaveLength(status === "denied" ? 0 : 1);
    expect(["denied", "completed"]).toContain(status);
  });

  it("repo transitionStatus only applies from the expected status", async () => {
    const h = runHarness();
    const r = await h.service.request(requestOf(h));
    if (!r.ok) throw new Error("expected ok");
    expect(await h.repo.transitionStatus(r.run.id, "queued", "running", {})).toBeNull();
    expect((await h.repo.transitionStatus(r.run.id, "pending_approval", "denied", {}))?.status).toBe("denied");
  });
});

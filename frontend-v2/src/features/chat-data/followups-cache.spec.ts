import type { FollowUp, FollowUpFrame } from "@texera-v2/protocol";
import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it } from "vitest";
import { applyFrame } from "./cache";
import { followUpById, followUpsKey, pendingFollowUps, upsertFollowUp } from "./followups-cache";
import { makeFollowUp } from "./test-fixtures";

let qc: QueryClient;

function listOf(chatId = "c1"): FollowUp[] | undefined {
  return qc.getQueryData<FollowUp[]>(followUpsKey(chatId));
}

function ids(list: readonly FollowUp[] | undefined): string[] {
  return (list ?? []).map(f => f.id);
}

function frame(type: FollowUpFrame["type"], followUp: FollowUp): FollowUpFrame {
  return { type, topic: `chat:${followUp.chatId}`, followUp };
}

beforeEach(() => {
  qc = new QueryClient();
});

describe("upsertFollowUp", () => {
  it("inserts a new row at the front when it is the newest", () => {
    const old = makeFollowUp({ id: "f1", createdAt: "2026-01-01T00:00:00.000Z" });
    const fresh = makeFollowUp({ id: "f2", createdAt: "2026-01-02T00:00:00.000Z" });
    expect(ids(upsertFollowUp([old], fresh))).toEqual(["f2", "f1"]);
  });

  it("replaces a row with the same id instead of duplicating it", () => {
    const list = [makeFollowUp({ id: "f2", createdAt: "2026-01-02T00:00:00.000Z" }), makeFollowUp({ id: "f1" })];
    const done = makeFollowUp({ id: "f1", status: "done", turnId: "t1" });
    const next = upsertFollowUp(list, done);
    expect(ids(next)).toEqual(["f2", "f1"]);
    expect(followUpById(next, "f1")).toMatchObject({ status: "done", turnId: "t1" });
  });

  it("keeps newest-first order regardless of arrival order", () => {
    const a = makeFollowUp({ id: "a", createdAt: "2026-01-01T00:00:00.000Z" });
    const b = makeFollowUp({ id: "b", createdAt: "2026-01-03T00:00:00.000Z" });
    const c = makeFollowUp({ id: "c", createdAt: "2026-01-02T00:00:00.000Z" });
    expect(ids(upsertFollowUp(upsertFollowUp(upsertFollowUp([], a), b), c))).toEqual(["b", "c", "a"]);
  });

  it("does not mutate the input list", () => {
    const list = [makeFollowUp({ id: "f1" })];
    upsertFollowUp(list, makeFollowUp({ id: "f1", status: "done" }));
    expect(list[0]?.status).toBe("pending");
  });
});

describe("pendingFollowUps and followUpById", () => {
  it("returns only the pending rows, in list order", () => {
    const list = [
      makeFollowUp({ id: "f3", status: "done" }),
      makeFollowUp({ id: "f2", status: "pending" }),
      makeFollowUp({ id: "f1", status: "cancelled" }),
      makeFollowUp({ id: "f0", status: "pending" }),
    ];
    expect(ids(pendingFollowUps(list))).toEqual(["f2", "f0"]);
  });

  it("finds a row by id or returns undefined", () => {
    const list = [makeFollowUp({ id: "f1" })];
    expect(followUpById(list, "f1")?.id).toBe("f1");
    expect(followUpById(list, "missing")).toBeUndefined();
  });
});

describe("follow-up frames", () => {
  it("inserts a created row into a loaded list", () => {
    qc.setQueryData(followUpsKey("c1"), [makeFollowUp({ id: "f1", createdAt: "2026-01-01T00:00:00.000Z" })]);
    applyFrame(qc, frame("followup.created", makeFollowUp({ id: "f2", createdAt: "2026-01-02T00:00:00.000Z" })));
    expect(ids(listOf())).toEqual(["f2", "f1"]);
  });

  it("replaces a row on updated without duplicating it", () => {
    qc.setQueryData(followUpsKey("c1"), [makeFollowUp({ id: "f1" })]);
    applyFrame(qc, frame("followup.updated", makeFollowUp({ id: "f1", status: "failed", detail: "login expired" })));
    applyFrame(qc, frame("followup.updated", makeFollowUp({ id: "f1", status: "failed", detail: "login expired" })));
    expect(ids(listOf())).toEqual(["f1"]);
    expect(listOf()?.[0]).toMatchObject({ status: "failed", detail: "login expired" });
  });

  it("ignores frames for another chat", () => {
    qc.setQueryData(followUpsKey("c1"), [makeFollowUp({ id: "f1" })]);
    applyFrame(qc, frame("followup.created", makeFollowUp({ id: "x", chatId: "c2" })));
    expect(ids(listOf("c1"))).toEqual(["f1"]);
    expect(listOf("c2")).toBeUndefined();
  });

  it("does not create a list for a chat that was never loaded", () => {
    applyFrame(qc, frame("followup.created", makeFollowUp({ id: "f1" })));
    expect(listOf()).toBeUndefined();
  });
});

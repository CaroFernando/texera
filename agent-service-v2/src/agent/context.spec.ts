import { describe, expect, it, vi } from "vitest";
import type { ModelMessage } from "ai";
import type { Part } from "@texera-v2/protocol";
import { createMemoryChangeStore } from "../ledger/store";
import { recentChanges, renderChange } from "./changes";
import { buildContext, partsToPlain, type ConversationMessage, type ContextInput, type SummaryState } from "./context";

const t0 = Date.parse("2026-12-01T10:00:00Z");
const at = (minute: number) => new Date(t0 + minute * 60_000);
const text = (value: string): Part[] => [{ type: "text", text: value }];

function msg(id: string, minute: number, authorKind: ConversationMessage["authorKind"], name: string, parts: Part[]) {
  return { id, createdAt: at(minute), authorKind, authorName: name, parts };
}

function input(over: Partial<ContextInput> = {}): ContextInput {
  return {
    conversation: [],
    budgetChars: 100_000,
    workflowOutline: "Workflow: 1 operators, 0 links",
    changeLines: [],
    selectionNames: [],
    catalog: "Utility: Filter (Filter) — Keep rows",
    summary: null,
    compact: vi.fn(async () => "unused"),
    task: "Reply to the latest message that mentions @Texera.",
    ...over,
  };
}

const lastUser = (messages: ModelMessage[]) => messages.filter(m => m.role === "user").pop()?.content as string;

describe("partsToPlain", () => {
  it("renders mentions as @name and operator refs as #label with a citable id", () => {
    const parts: Part[] = [
      { type: "text", text: "Ask " },
      { type: "mention", target: { kind: "agent", handle: "texera", name: "Texera" } },
      { type: "text", text: " about " },
      { type: "operatorRef", operatorId: "op-1", label: "Filter" },
    ];
    expect(partsToPlain(parts)).toBe("Ask @Texera about #Filter [[op:op-1]]");
  });
});

describe("buildContext", () => {
  it("renders the transcript as Name (hh:mm) lines, agent replies as assistant messages, and adds the workflow block", async () => {
    const result = await buildContext(
      input({
        conversation: [
          msg("1", 2, "user", "Ana", text("Why are rows missing?")),
          msg("2", 3, "agent", "Texera", text("The filter drops them [[op:op-1]].")),
          msg("3", 4, "user", "Ben", text("Which filter?")),
        ],
        selectionNames: ["Filter (op-1)"],
      }),
    );
    const { messages } = result;
    expect(messages[0]).toEqual({ role: "user", content: "Ana (10:02): Why are rows missing?" });
    expect(messages[1]).toEqual({ role: "assistant", content: "The filter drops them [[op:op-1]]." });
    const final = lastUser(messages);
    expect(final).toContain("Ben (10:04): Which filter?");
    expect(final).toContain("<workflow>\nWorkflow: 1 operators, 0 links\n</workflow>");
    expect(final).toContain("<selected_operators>Filter (op-1)</selected_operators>");
    expect(final).toContain("<operator_catalog>");
    expect(final.endsWith("Reply to the latest message that mentions @Texera.")).toBe(true);
    expect(result.omitted).toBe(0);
  });

  it("lists the changes since the last reply, or says there are none", async () => {
    const withChanges = await buildContext(
      input({
        conversation: [msg("1", 1, "user", "Ana", text("what changed?"))],
        changeLines: ['- Ana changed Filter predicate: "a > 1" → "a > 2"'],
      }),
    );
    expect(lastUser(withChanges.messages)).toContain('- Ana changed Filter predicate: "a > 1" → "a > 2"');
    const none = await buildContext(input({ conversation: [msg("1", 1, "user", "Ana", text("hi"))] }));
    expect(lastUser(none.messages)).toContain("<changes_since_your_last_reply>\n(none)");
  });

  it("compacts older messages into a summary once the budget is exceeded, and does not compact again for the same messages", async () => {
    const conversation = Array.from({ length: 20 }, (_, i) =>
      msg(`m${String(i).padStart(2, "0")}`, i, "user", "Ana", text(`message number ${i} ${"x".repeat(200)}`)),
    );
    const compact = vi.fn(async (older: ConversationMessage[], previous: string | null) => {
      return `summary of ${older.length} messages (previous: ${previous ?? "none"})`;
    });
    const first = await buildContext(input({ conversation, budgetChars: 2500, compact }));

    expect(compact).toHaveBeenCalledTimes(1);
    expect(first.summary?.text).toContain("summary of");
    expect(first.summary?.coversThroughId).toBe(
      "m" + String(conversation.length - 1 - countKept(first.messages)).padStart(2, "0"),
    );
    const summaryMessage = first.messages[0];
    expect(summaryMessage.role).toBe("user");
    expect(String(summaryMessage.content)).toContain("Summary of the earlier conversation");
    // The oldest message is gone from the transcript; the newest is verbatim.
    expect(JSON.stringify(first.messages)).not.toContain("message number 0 ");
    expect(JSON.stringify(first.messages)).toContain("message number 19 ");

    const second = await buildContext(input({ conversation, budgetChars: 2500, compact, summary: first.summary }));
    expect(compact).toHaveBeenCalledTimes(1);
    expect(second.summary).toBe(first.summary);
  });

  it("folds only the new messages into an existing summary", async () => {
    const old = Array.from({ length: 10 }, (_, i) =>
      msg(`a${i}`, i, "user", "Ana", text(`old ${i} ${"y".repeat(300)}`)),
    );
    const summary: SummaryState = { text: "earlier stuff", coversThroughId: "a0", coversThroughCreatedAt: at(0) };
    const seen: string[][] = [];
    const compact = vi.fn(async (older: ConversationMessage[], previous: string | null) => {
      seen.push(older.map(m => m.id));
      expect(previous).toBe("earlier stuff");
      return "updated";
    });
    const result = await buildContext(input({ conversation: old, budgetChars: 2000, compact, summary }));
    expect(seen[0]).not.toContain("a0");
    expect(seen[0][0]).toBe("a1");
    expect(result.summary?.text).toBe("updated");
  });

  it("degrades when compaction fails: the older messages are dropped and counted as omitted", async () => {
    const conversation = Array.from({ length: 10 }, (_, i) => msg(`c${i}`, i, "user", "Ana", text("z".repeat(400))));
    const result = await buildContext(
      input({
        conversation,
        budgetChars: 2000,
        compact: async () => {
          throw new Error("model down");
        },
      }),
    );
    expect(result.summary).toBeNull();
    expect(result.omitted).toBeGreaterThan(0);
    expect(result.messages.length).toBeGreaterThan(0);
  });
});

/** How many transcript messages the rendered context kept verbatim (user lines count per message). */
function countKept(messages: ModelMessage[]): number {
  return messages
    .filter(m => m.role === "user" && String(m.content).includes("message number"))
    .reduce(
      (n, m) =>
        n +
        String(m.content)
          .split("\n")
          .filter(l => l.includes("message number")).length,
      0,
    );
}

describe("changes since the last reply", () => {
  it("renders edits with author names and keeps only the newest ones after the cursor", async () => {
    const ledger = createMemoryChangeStore();
    const base = {
      wid: 7,
      authorKind: "user" as const,
      authorUid: 1,
      authorName: "Ana",
      createdAt: at(0),
      updatedAt: at(0),
    };
    await ledger.insert({
      ...base,
      op: "addOperator",
      entityId: "op-2",
      before: null,
      after: { operatorID: "op-2", operatorType: "Sort" },
    });
    await ledger.insert({
      ...base,
      op: "addLink",
      entityId: "l1",
      before: null,
      after: {
        linkID: "l1",
        source: { operatorID: "op-1", portID: "out0" },
        target: { operatorID: "op-2", portID: "in0" },
      },
    });
    await ledger.insert({
      ...base,
      authorName: "Ben",
      op: "removeOperator",
      entityId: "op-9",
      before: { operatorID: "op-9", operatorType: "Join" },
      after: null,
    });
    const changes = await recentChanges(ledger, 7, 0, 2);
    expect(changes.map(c => c.op)).toEqual(["addLink", "removeOperator"]);
    expect(renderChange(changes[0], new Map())).toBe("Ana connected op-1.out0 → op-2.in0");
    expect(renderChange(changes[1], new Map([["op-9", "Join"]]))).toBe("Ben removed Join");
    expect((await recentChanges(ledger, 7, changes[0].id, 10)).map(c => c.id)).toEqual([changes[1].id]);
  });
});

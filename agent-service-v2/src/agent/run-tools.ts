import { tool, type ToolSet } from "ai";
import { z } from "zod";
import type { AgentRun, WorkflowContent } from "@texera-v2/protocol";
import type { RunPort, RunRequestResult } from "../runs/port";
import type { StepInfo, Toolkit } from "./tools";

export interface RunToolDeps {
  runs: RunPort;
  wid: number;
  chatId: string;
  turnId: string;
  agent: { handle: string; name: string };
  requestedBy: { uid: number; name: string };
  token: string;
  /** Where the reply lives: its thread root, or the reply itself for a channel message. */
  threadRootId: string;
  replyId: string;
  /** Computing unit from the trigger message's context, when the requester picked one. */
  cuid?: number;
  /** The live workflow (what a run executes), not the draft. Rejects when it cannot be loaded. */
  live(): Promise<WorkflowContent>;
  /** Whether this turn has pending proposed edits. */
  hasDraft(): boolean;
  /** Called with the created run, so the runner can put its id on the reply. */
  onRun(run: AgentRun): void;
}

/** Plain-words errors the model can act on. */
export const RUN_REASON_TEXT: Record<Exclude<RunRequestResult, { ok: true }>["reason"], string> = {
  no_computing_unit:
    "No computing unit is available for you. Ask a person to pick one in the run toolbar, then ask me again.",
  run_disabled: "Running workflows is turned off in this workflow.",
  too_many_runs: "Too many runs were asked for in this turn. Report what you have instead.",
  empty_workflow: "The workflow has no operators to run.",
};

const DRAFT_NOTE =
  " Note: the run uses what is on the canvas now, not your proposed changes; the proposed changes are not part of this run.";

/**
 * runWorkflow (M2): asks for a run of the live workflow. The run is approved by a teammate ("ask") or starts at once
 * ("auto"); its results come back in a follow-up turn, never in this reply.
 */
export function createRunToolkit(deps: RunToolDeps): Toolkit {
  const tools: ToolSet = {
    runWorkflow: tool({
      description:
        "Ask to run the workflow on the canvas (not your proposed changes). A teammate may need to approve it. Results come back in a follow-up; never report results before then.",
      inputSchema: z.object({
        reason: z.string().min(1).max(200).describe("Why the run helps, in plain words."),
        targetOperatorIds: z
          .array(z.string().min(1).max(200))
          .max(50)
          .optional()
          .describe("Operators whose results to collect; omit to collect the final operators."),
      }),
      execute: async ({ reason, targetOperatorIds }) => {
        let content: WorkflowContent;
        try {
          content = await deps.live();
        } catch {
          return { error: "The workflow could not be loaded, so I can't run it right now." };
        }
        const known = new Set(content.operators.map(o => o.operatorID));
        const missing = (targetOperatorIds ?? []).filter(id => !known.has(id));
        if (missing.length > 0) return { error: `No operator ${missing.join(", ")} in this workflow.` };

        const res = await deps.runs.request({
          wid: deps.wid,
          chatId: deps.chatId,
          turnId: deps.turnId,
          messageId: deps.replyId,
          threadRootId: deps.threadRootId,
          agent: deps.agent,
          requestedBy: deps.requestedBy,
          token: deps.token,
          cuid: deps.cuid,
          reason,
          targetOperatorIds: targetOperatorIds ?? [],
          content,
        });
        if (!res.ok) return { error: RUN_REASON_TEXT[res.reason] ?? res.message };

        deps.onRun(res.run);
        const n = res.run.number;
        const pending = res.run.status === "pending_approval";
        let message = pending
          ? `Waiting for a teammate to approve run #${n}. Tell the person it is waiting; the results come in a follow-up once it has run.`
          : `Run #${n} started; you will get the results in a follow-up.`;
        if (deps.hasDraft()) message += DRAFT_NOTE;
        return {
          ok: true,
          runId: res.run.id,
          number: n,
          status: res.run.status,
          message,
          step: { label: pending ? "Asked to run the workflow" : `Started run #${n}`, operatorIds: [] },
        };
      },
    }),
  };

  return {
    tools,
    describeCall() {
      return { label: "Asking to run the workflow" } as StepInfo;
    },
    describeResult(_name, _input, output) {
      const out = (output ?? {}) as { step?: StepInfo; error?: string };
      if (out.step) return out.step;
      if (out.error) return { label: "Could not run the workflow" };
      return { label: "Ran the workflow" };
    },
  };
}

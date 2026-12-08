import { tool, type ToolSet } from "ai";
import { z } from "zod";
import type { Part, WorkflowContent } from "@texera-v2/protocol";
import type { AttachmentPort } from "../attachments/port";
import type { ChartRenderer, ChartSource } from "../render/port";
import type { StepInfo, Toolkit } from "./tools";
import { operatorName } from "./workflow-view";

export interface ChartToolDeps {
  wid: number;
  chatId: string;
  token: string;
  charts: { source: ChartSource; renderer: ChartRenderer };
  /** Stores the rendered PNG. Without it the chart cannot be shown in the chat. */
  attachments?: AttachmentPort;
  /** The live workflow, for the operator's name. Rejects when it cannot be loaded. */
  live(): Promise<WorkflowContent>;
  /** A rendered chart: the image part for the reply and the note for the model's next step. */
  onChart(chart: { part: Part; png: Uint8Array; note: string }): void;
  /** Called on every viewChart call, whatever the outcome. */
  onUse?(): void;
}

export const CHART_SIZE = { width: 960, height: 600 } as const;
/** viewChart calls allowed per turn (each one adds an image to the model's context). */
export const MAX_CHARTS_PER_TURN = 2;

const UNAVAILABLE =
  "Chart rendering is unavailable here. Read the numbers in the run summary instead and say what you can and cannot see.";

/**
 * viewChart (vision): shows an operator's latest chart. The chart is rendered to a PNG, stored as an attachment,
 * put on the reply for everyone to see, and given to the model for its next step.
 */
export function createChartToolkit(deps: ChartToolDeps): Toolkit {
  let viewed = 0;
  const tools: ToolSet = {
    viewChart: tool({
      description:
        "Look at an operator's latest chart (from its last run). The chart is shown to the team in the reply and to you for the next step. Run the workflow first when there are no results yet.",
      inputSchema: z.object({
        operatorId: z.string().min(1).max(200),
        reason: z.string().max(200).optional(),
      }),
      execute: async ({ operatorId }) => {
        if (viewed >= MAX_CHARTS_PER_TURN) {
          return { error: `Already looked at ${MAX_CHARTS_PER_TURN} charts this turn. Describe those instead.` };
        }
        viewed++;
        deps.onUse?.();
        let live: WorkflowContent;
        try {
          live = await deps.live();
        } catch {
          return { error: "The workflow could not be loaded, so I can't look at its charts right now." };
        }
        const op = live.operators.find(o => o.operatorID === operatorId);
        if (!op) return { error: `No operator ${operatorId} in this workflow.` };
        const label = operatorName(op);
        const step = { label: `Looked at the ${label} chart`, operatorIds: [operatorId] };

        let chart: Awaited<ReturnType<ChartSource["latestChart"]>>;
        try {
          chart = await deps.charts.source.latestChart(deps.wid, operatorId, deps.token);
        } catch (err) {
          return { error: err instanceof Error ? err.message : String(err), step };
        }
        if (!chart) {
          return {
            message: `No chart results for ${label} yet; run the workflow (runWorkflow) and look at it in the follow-up.`,
            step,
          };
        }

        const rendered = await deps.charts.renderer.renderHtml(chart.html, CHART_SIZE).catch(() => null);
        if (!rendered || !deps.attachments) return { error: UNAVAILABLE, step };

        try {
          const attachment = await deps.attachments.create({
            chatId: deps.chatId,
            bytes: rendered.png,
            mediaType: "image/png",
            name: `${label} chart.png`,
            width: rendered.width,
            height: rendered.height,
          });
          const part: Part = {
            type: "image",
            attachmentId: attachment.id,
            alt: `${label} chart`.slice(0, 200),
            width: rendered.width,
            height: rendered.height,
          };
          deps.onChart({
            part,
            png: rendered.png,
            note: `Here is the rendered ${label} chart (from ${chart.label}).`,
          });
        } catch (err) {
          return { error: err instanceof Error ? err.message : String(err), step };
        }
        return {
          ok: true,
          message: "The chart is attached to your reply, and you can see it in the next step. Describe what it shows.",
          step,
        };
      },
    }),
  };

  return {
    tools,
    describeCall(_name, input) {
      const id = String((input as { operatorId?: unknown } | null)?.operatorId ?? "");
      return { label: `Looking at the ${id} chart`, operatorIds: id ? [id] : [] } as StepInfo;
    },
    describeResult(_name, _input, output) {
      const out = (output ?? {}) as { step?: StepInfo; error?: string };
      if (out.error) return { label: "Could not look at the chart" };
      if (out.step) return out.step;
      return { label: "Looked at the chart" };
    },
  };
}

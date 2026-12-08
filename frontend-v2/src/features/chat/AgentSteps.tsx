import { useState } from "react";
import { isAgentActive, type AgentMeta, type AgentStep } from "@texera-v2/protocol";
import { Check, ChevronDown, ChevronRight, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { OperatorChip, type OperatorHandlers } from "./Parts";

export interface AgentStepsProps extends OperatorHandlers {
  agent: AgentMeta;
  /** Shows a Stop button while the turn is active. */
  onStop?: () => void;
}

/**
 * The agent's work log. While the turn is active it shows a spinner with the current step and the steps
 * expanded; once done it collapses to "Worked through N steps".
 */
export function AgentSteps({ agent, onStop, ...handlers }: AgentStepsProps) {
  const [open, setOpen] = useState(false);
  const active = isAgentActive(agent.status);
  const steps = agent.steps;
  if (!active && steps.length === 0) return null;
  // Notes are the agent's own short remarks ("Let me check the filter."); only actions count as steps.
  const toolCount = steps.filter(s => s.kind !== "note").length || steps.length;

  const runningSteps = steps.filter(s => s.state === "running");
  const current = runningSteps[runningSteps.length - 1];
  const expanded = active || open;
  const activeLabel = steps.length === 0 ? "Thinking…" : current ? `Working… ${current.label}` : "Working…";

  return (
    <div className="mb-1.5">
      <div className="flex items-center gap-2 text-[12px] text-ink-2">
        {active ? (
          <>
            <Spinner size={12} label="Agent is working" />
            <span className="min-w-0 truncate">{activeLabel}</span>
            {onStop && (
              <Button size="sm" className="ml-auto h-6 px-2 text-[11.5px]" onClick={onStop}>
                Stop
              </Button>
            )}
          </>
        ) : (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen(o => !o)}
            className="flex cursor-pointer items-center gap-1 hover:text-ink"
          >
            {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            {`Worked through ${toolCount} ${toolCount === 1 ? "step" : "steps"}`}
          </button>
        )}
      </div>
      {expanded && steps.length > 0 && (
        <ol className="mt-1.5 ml-1 space-y-1 border-l border-line pl-3">
          {steps.map(step => (
            <StepRow key={step.id} step={step} {...handlers} />
          ))}
        </ol>
      )}
    </div>
  );
}

function StepRow({ step, ...handlers }: { step: AgentStep } & OperatorHandlers) {
  if (step.kind === "note") {
    return (
      <li className="flex items-start gap-2 text-[12px] text-ink-3 italic">
        <span className="mt-[7px] ml-[3px] size-1.5 shrink-0 rounded-full bg-ink-3/60" aria-hidden />
        <span className="min-w-0">{step.label}</span>
      </li>
    );
  }
  return (
    <li className="flex items-start gap-2 text-[12px] text-ink-2">
      <span className="mt-[3px] grid size-3 shrink-0 place-items-center">
        {step.state === "running" ? (
          <Spinner size={11} label="Running" />
        ) : step.state === "error" ? (
          <X size={12} className="text-err" aria-label="Failed" />
        ) : (
          <Check size={12} className="text-ok" aria-label="Done" />
        )}
      </span>
      <span className="min-w-0">
        {step.label}
        {step.operatorIds?.map(id => (
          <OperatorChip key={id} operatorId={id} label={id} {...handlers} />
        ))}
      </span>
    </li>
  );
}

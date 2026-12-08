import type { AgentRun, AgentRunStatus } from "@texera-v2/protocol";
import { Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { Spinner } from "@/components/ui/spinner";
import type { OperatorNameLookup } from "./proposal-format";

export interface RunCardProps {
  run: AgentRun;
  operatorName: OperatorNameLookup;
  /** False for people who cannot approve or cancel runs. */
  canAct: boolean;
  /** Label of the action in progress; disables the actions. */
  busy?: string | null;
  error?: string | null;
  onApprove: () => void;
  onDeny: () => void;
  onCancel: () => void;
  /** Opens the results drawer on one of the run's target operators. */
  onOpenResults?: (operatorId: string) => void;
}

const MAX_SUMMARY_ROWS = 6;

const TERMINAL_HEADLINE: Partial<Record<AgentRunStatus, string>> = {
  failed: "failed",
  timed_out: "timed out",
  cancelled: "cancelled",
  denied: "denied",
};

/** The agent's request to run the workflow, and how that run went. */
export function RunCard({
  run,
  operatorName,
  canAct,
  busy = null,
  error = null,
  onApprove,
  onDeny,
  onCancel,
  onOpenResults,
}: RunCardProps) {
  const name = (id: string) => operatorName(id) ?? "an operator";
  const targets = run.targetOperatorIds;
  const targetNames = targets.length > 0 ? targets.map(name).join(", ") : "all results";
  const actionsDisabled = !canAct || busy !== null;
  const openTargets = targets.length > 0 ? targets : Object.keys(run.operators);
  const summary = Object.entries(run.operators).slice(0, MAX_SUMMARY_ROWS);

  return (
    <section
      aria-label={`Run #${run.number}`}
      data-status={run.status}
      className={cn(
        "mt-2 rounded-xl border bg-surface p-3",
        run.status === "pending_approval" ? "border-agent/40" : "border-line",
        (run.status === "cancelled" || run.status === "denied") && "opacity-70",
      )}
    >
      {run.status === "pending_approval" && (
        <>
          <div className="flex items-center gap-2 text-[12px] font-semibold text-ink">
            <Play size={13} className="text-agent" aria-hidden="true" />
            Texera wants to run the workflow
            <span className="ml-auto text-[11px] font-normal text-ink-3">{`Run #${run.number}`}</span>
          </div>
          <p className="mt-1 text-[13px] text-ink">{run.reason}</p>
          <p className="mt-1 text-[12px] text-ink-2">{`Collects results from: ${targetNames}`}</p>
          {canAct ? (
            <div className="mt-3 flex gap-2">
              <Button variant="agent" size="sm" onClick={onApprove} disabled={actionsDisabled}>
                Approve
              </Button>
              <Button size="sm" onClick={onDeny} disabled={actionsDisabled}>
                Deny
              </Button>
            </div>
          ) : (
            <p className="mt-3 text-[11.5px] text-ink-3">Waiting for someone who can edit to approve.</p>
          )}
        </>
      )}

      {(run.status === "queued" || run.status === "running") && (
        <div className="flex items-center gap-2 text-[12.5px] text-ink">
          <Spinner size={13} label={run.status === "queued" ? "Queued" : "Running"} />
          <span>{`${run.status === "queued" ? "Queued" : "Running"}… (run #${run.number})`}</span>
          {canAct && (
            <Button size="sm" className="ml-auto" onClick={onCancel} disabled={actionsDisabled}>
              Cancel run
            </Button>
          )}
        </div>
      )}

      {run.status === "completed" && (
        <>
          <div className="text-[12.5px] font-semibold text-ink">{`Run #${run.number} completed`}</div>
          {summary.length > 0 && (
            <table className="mt-2 w-full text-left text-[12px]">
              <thead className="text-ink-3">
                <tr>
                  <th scope="col" className="font-medium">
                    Operator
                  </th>
                  <th scope="col" className="font-medium">
                    In
                  </th>
                  <th scope="col" className="font-medium">
                    Out
                  </th>
                </tr>
              </thead>
              <tbody>
                {summary.map(([id, s]) => (
                  <tr key={id} className="text-ink-2">
                    <td className="py-0.5 pr-2">{name(id)}</td>
                    <td className="py-0.5 pr-2 font-mono tabular-nums">{s.inputTuples.toLocaleString("en-US")}</td>
                    <td className="py-0.5 font-mono tabular-nums">{s.outputTuples.toLocaleString("en-US")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {onOpenResults && openTargets.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-2">
              {openTargets.map(id => (
                <Button
                  key={id}
                  size="sm"
                  aria-label={`Open results for ${name(id)}`}
                  onClick={() => onOpenResults(id)}
                >
                  Open results
                </Button>
              ))}
            </div>
          )}
        </>
      )}

      {(run.status === "failed" || run.status === "timed_out") && (
        <>
          <div className="text-[12.5px] font-semibold text-err">{`Run #${run.number} ${TERMINAL_HEADLINE[run.status]}`}</div>
          {run.errors.length > 0 && (
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-[12px] text-ink-2">
              {run.errors.map((e, i) => (
                <li key={i} className="break-words [overflow-wrap:anywhere]">
                  {e}
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {(run.status === "cancelled" || run.status === "denied") && (
        <div className="text-[12px] text-ink-3">{`Run #${run.number} ${TERMINAL_HEADLINE[run.status]}`}</div>
      )}

      {busy && (
        <div className="mt-2 flex items-center gap-2 text-[12px] text-ink-2">
          <Spinner size={12} label={busy} />
          {busy}
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 text-[12px] text-err">
          {error}
        </p>
      )}
    </section>
  );
}

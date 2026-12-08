import type { Proposal } from "@texera-v2/protocol";
import { AlertTriangle, Check, Crosshair, Lock, Undo2, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { Spinner } from "@/components/ui/spinner";
import {
  commandOperatorIds,
  describeCommands,
  PROPOSAL_STATUS_LABEL,
  relativeTime,
  type OperatorNameLookup,
  type TypeNameLookup,
} from "./proposal-format";

export interface ProposalCardProps {
  proposal: Proposal;
  operatorName: OperatorNameLookup;
  typeName?: TypeNameLookup;
  /** False for people who cannot edit the workflow: the card shows its state but no actions. */
  canAct: boolean;
  /** Label of the action in progress ("Accepting…"); disables the actions. */
  busy?: string | null;
  error?: string | null;
  onAccept: () => void;
  onReject: () => void;
  onRevert: () => void;
  onRedo: () => void;
  /** Renews the locks of a pending proposal. */
  onKeep?: () => void;
  /** Focus toggle: the canvas centers on this proposal's operators and highlights them. Shown while pending. */
  onFocus?: (on: boolean) => void;
  focused?: boolean;
  onHoverOperators?: (operatorIds: string[]) => void;
}

const STATUS_CLASS: Record<Proposal["status"], string> = {
  pending: "bg-agent-soft text-agent",
  accepted: "bg-ok/10 text-ok",
  rejected: "bg-ink/[0.06] text-ink-3",
  stale: "bg-warn/15 text-warn",
  superseded: "bg-ink/[0.06] text-ink-3",
  reverted: "bg-ink/[0.06] text-ink-3",
};

/** A workflow edit the agent proposed (or applied), with the actions that apply to its state. */
export function ProposalCard({
  proposal,
  operatorName,
  typeName,
  canAct,
  busy = null,
  error = null,
  onAccept,
  onReject,
  onRevert,
  onRedo,
  onKeep,
  onFocus,
  focused = false,
  onHoverOperators,
}: ProposalCardProps) {
  const { status } = proposal;
  const descriptions = describeCommands(proposal.commands, operatorName, typeName);
  const actionsDisabled = !canAct || busy !== null;
  const decider = proposal.decidedBy?.name;
  const decidedAt = proposal.decidedAt ? relativeTime(proposal.decidedAt) : null;

  return (
    <section
      aria-label={`Proposal #${proposal.number}`}
      data-status={status}
      className={cn(
        "mt-2 rounded-xl border bg-surface p-3",
        status === "pending" ? "border-agent/40 shadow-[0_0_0_3px_var(--color-agent-soft)]" : "border-line",
      )}
    >
      <div className="flex items-center gap-2 text-[12px] font-semibold text-ink">
        <Wand2 size={13} className="text-agent" aria-hidden="true" />
        <span className="whitespace-nowrap">{`Proposal #${proposal.number}`}</span>
        <span className={cn("ml-auto rounded-full px-2 py-0.5 text-[10.5px] font-medium", STATUS_CLASS[status])}>
          {PROPOSAL_STATUS_LABEL[status]}
        </span>
      </div>
      <div className="mt-1 text-[13px] font-medium text-ink">{proposal.title}</div>
      {proposal.origin.chatVisibility === "private" && (
        <div className="mt-0.5 flex items-center gap-1 text-[11.5px] text-ink-3">
          <Lock size={11} aria-hidden="true" />
          {proposal.origin.ownerName ? `from ${proposal.origin.ownerName}'s private chat` : "from a private chat"}
        </div>
      )}

      <ol className="mt-2 space-y-1.5">
        {proposal.commands.map((cmd, i) => {
          const ids = commandOperatorIds(cmd);
          return (
            <li
              key={cmd.id}
              className="flex gap-2 text-[12px] leading-snug"
              onMouseEnter={() => onHoverOperators?.(ids)}
              onMouseLeave={() => onHoverOperators?.([])}
            >
              <span className="mt-[1px] font-mono font-bold text-ink-3">{i + 1}.</span>
              <div className="min-w-0">
                <div className="text-ink">{descriptions[i]}</div>
                {cmd.rationale && <div className="text-ink-2">{cmd.rationale}</div>}
              </div>
            </li>
          );
        })}
      </ol>

      {status === "pending" && !canAct && (
        <p className="mt-3 text-[11.5px] text-ink-3">Only people who can edit this workflow can accept.</p>
      )}
      {status === "pending" && canAct && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button variant="agent" size="sm" onClick={onAccept} disabled={actionsDisabled}>
            <Check size={13} /> Accept
          </Button>
          <Button size="sm" onClick={onReject} disabled={actionsDisabled}>
            Reject
          </Button>
          {onKeep && (
            <Button size="sm" variant="ghost" onClick={onKeep} disabled={actionsDisabled}>
              Keep locks
            </Button>
          )}
        </div>
      )}
      {status === "pending" && onFocus && (
        <div className="mt-2">
          <Button size="sm" variant="ghost" aria-pressed={focused} onClick={() => onFocus(!focused)}>
            <Crosshair size={13} aria-hidden="true" />
            Focus on canvas
          </Button>
        </div>
      )}

      {status === "accepted" && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-[11.5px] text-ink-3">
          <span>
            {proposal.mode === "auto"
              ? "Applied automatically"
              : `Accepted${decider ? ` by ${decider}` : ""}${decidedAt ? ` · ${decidedAt}` : ""}`}
          </span>
          <Button size="sm" variant="ghost" onClick={onRevert} disabled={actionsDisabled} className="ml-auto">
            <Undo2 size={13} /> Revert
          </Button>
        </div>
      )}

      {status === "stale" && (
        <div className="mt-3 rounded-lg bg-warn/10 p-2.5 text-[12px] text-ink">
          <div className="flex items-center gap-1.5 font-medium">
            <AlertTriangle size={13} className="text-warn" aria-hidden="true" /> The workflow changed since this was
            proposed
          </div>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-ink-2">
            {proposal.conflicts.map(c => (
              <li key={c.entityId}>{c.by ? `${c.label} was changed by ${c.by}` : `${c.label} was changed`}</li>
            ))}
          </ul>
          <Button size="sm" className="mt-2" onClick={onRedo} disabled={actionsDisabled}>
            Ask Texera to redo
          </Button>
        </div>
      )}

      {status === "rejected" && (
        <p className="mt-3 text-[11.5px] text-ink-3">
          {`Rejected${decider ? ` by ${decider}` : ""}${decidedAt ? ` · ${decidedAt}` : ""}`}
        </p>
      )}
      {status === "superseded" && <p className="mt-3 text-[11.5px] text-ink-3">Superseded by a newer proposal.</p>}
      {status === "reverted" && <p className="mt-3 text-[11.5px] text-ink-3">Reverted.</p>}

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

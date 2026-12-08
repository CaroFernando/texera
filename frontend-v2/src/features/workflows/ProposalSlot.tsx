/**
 * Connects a proposal card under an agent reply to the workflow agent state (accept / reject / revert / keep /
 * redo) and to the canvas preview.
 */
import type { Proposal, WorkflowAgentState } from "@texera-v2/protocol";
import { useState } from "react";
import { ProposalCard } from "@/features/chat";
import { useSendMessage } from "@/features/chat-data";
import {
  proposalById,
  useAcceptProposal,
  useKeepProposal,
  useRejectProposal,
  useRevertProposal,
} from "@/features/workflow-state";

export interface ProposalSlotProps {
  proposalId: string;
  state: WorkflowAgentState | undefined;
  operatorName(id: string): string | undefined;
  typeName(operatorType: string): string | undefined;
  previewId: string | null;
  onPreview(id: string | null): void;
  onHoverOperators(ids: string[]): void;
  /** Who is looking: decides whether the approver policy lets them act. */
  meUid: number;
  meIsOwner: boolean;
}

const errorText = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

export function ProposalSlot(props: ProposalSlotProps) {
  const proposal = props.state ? proposalById(props.state, props.proposalId) : undefined;
  if (!proposal) return null;
  const s = props.state!;
  // Mirrors the server's approver policy, so people who would get a 403 don't see the buttons.
  const canAct =
    s.canWrite &&
    (s.settings.proposalApprover === "anyWriter" || proposal.requestedBy.uid === props.meUid || props.meIsOwner);
  return <ProposalSlotInner {...props} proposal={proposal} canWrite={canAct} />;
}

function ProposalSlotInner(props: ProposalSlotProps & { proposal: Proposal; canWrite: boolean }) {
  const { proposal } = props;
  const accept = useAcceptProposal();
  const reject = useRejectProposal();
  const revert = useRevertProposal();
  const keep = useKeepProposal();
  const send = useSendMessage(proposal.chatId);
  const [error, setError] = useState<string | null>(null);

  const busy = accept.isPending
    ? "Accepting…"
    : reject.isPending
      ? "Rejecting…"
      : revert.isPending
        ? "Reverting…"
        : send.isPending
          ? "Asking Texera…"
          : null;

  const run = (label: string, fn: (opts: { onError(e: unknown): void; onSuccess(): void }) => void) => {
    setError(null);
    fn({
      onError: e => setError(`Couldn't ${label}: ${errorText(e, "please try again.")}`),
      onSuccess: () => {
        if (props.previewId === proposal.id) props.onPreview(null);
      },
    });
  };

  const redo = () => {
    const conflicts = proposal.conflicts.map(c => `${c.label}${c.by ? ` (changed by ${c.by})` : ""}`).join(", ");
    setError(null);
    void send
      .mutateAsync({
        parts: [
          { type: "mention", target: { kind: "agent", handle: proposal.agent.handle, name: proposal.agent.name } },
          {
            type: "text",
            text: ` please redo proposal #${proposal.number} (“${proposal.title}”) on the current workflow${
              conflicts ? `; these changed since: ${conflicts}` : ""
            }.`,
          },
        ],
      })
      .catch(e => setError(`Couldn't ask ${proposal.agent.name}: ${errorText(e, "please try again.")}`));
  };

  return (
    <ProposalCard
      proposal={proposal}
      operatorName={props.operatorName}
      typeName={type => props.typeName(type) ?? type}
      canAct={props.canWrite}
      busy={busy}
      error={error}
      onAccept={() => run("accept", o => accept.mutate(proposal.id, o))}
      onReject={() => run("reject", o => reject.mutate(proposal.id, o))}
      onRevert={() => run("revert", o => revert.mutate(proposal.id, o))}
      onKeep={() => run("keep the locks", o => keep.mutate(proposal.id, o))}
      onRedo={redo}
      previewing={props.previewId === proposal.id}
      onPreview={on => props.onPreview(on ? proposal.id : null)}
      onHoverOperators={props.onHoverOperators}
    />
  );
}

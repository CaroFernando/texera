/** Connects a run card under an agent reply to the runs cache (approve / deny / cancel / open results). */
import type { AgentRun } from "@texera-v2/protocol";
import { useState } from "react";
import { RunCard } from "@/features/chat";
import { useApproveRun, useCancelRun, useDenyRun, useRun } from "@/features/workflow-state";

export interface RunSlotProps {
  wid: number;
  runId: string;
  canWrite: boolean;
  operatorName(id: string): string | undefined;
  onOpenResults(run: AgentRun, operatorId: string): void;
}

const errorText = (e: unknown) => (e instanceof Error && e.message ? e.message : "please try again.");

export function RunSlot({ wid, runId, canWrite, operatorName, onOpenResults }: RunSlotProps) {
  const run = useRun(wid, runId);
  const approve = useApproveRun();
  const deny = useDenyRun();
  const cancel = useCancelRun();
  const [error, setError] = useState<string | null>(null);
  if (!run) return null;
  const busy = approve.isPending ? "Starting…" : deny.isPending ? "Denying…" : cancel.isPending ? "Cancelling…" : null;
  const act = (label: string, m: { mutate(id: string, o: { onError(e: unknown): void }): void }) => {
    setError(null);
    m.mutate(runId, { onError: e => setError(`Couldn't ${label}: ${errorText(e)}`) });
  };
  const data = run;
  return (
    <RunCard
      run={data}
      operatorName={operatorName}
      canAct={canWrite}
      busy={busy}
      error={error}
      onApprove={() => act("approve the run", approve)}
      onDeny={() => act("deny the run", deny)}
      onCancel={() => act("cancel the run", cancel)}
      onOpenResults={operatorId => onOpenResults(data, operatorId)}
    />
  );
}

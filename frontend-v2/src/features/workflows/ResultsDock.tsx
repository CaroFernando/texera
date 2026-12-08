/**
 * The results drawer of the workspace: pages of the selected operator's output from the latest human run (result-
 * service), its console and errors, and an "Agent run #N" tab with the stored rows of an agent run.
 */
import type { AgentRun } from "@texera-v2/protocol";
import { useState } from "react";
import { ResultsPanel } from "@/features/run-ui";
import type { UseExecutionResult } from "@/features/execution/use-execution";
import { useLatestExecution, useResultPage } from "@/features/execution/use-result-page";
import { errorsForOperator } from "@/features/execution/store";
import { useRunResult } from "@/features/workflow-state";

const PAGE_SIZE = 20;

export interface ResultsDockProps {
  wid: number;
  open: boolean;
  onToggle(): void;
  execution: UseExecutionResult;
  operators: { id: string; label: string }[];
  activeOperatorId: string | null;
  onSelectOperator(id: string): void;
  /** Agent run whose stored rows are shown in their own tab. */
  agentRun: { run: AgentRun; operatorId: string } | null;
}

export function ResultsDock(props: ResultsDockProps) {
  const { execution, activeOperatorId } = props;
  const [pageIndex, setPageIndex] = useState(1);
  const [pageFor, setPageFor] = useState<string | null>(activeOperatorId);
  // Back to the first page when another operator is selected.
  if (pageFor !== activeOperatorId) {
    setPageFor(activeOperatorId);
    setPageIndex(1);
  }
  const latest = useLatestExecution(props.wid, execution.executionId, execution.runInFlight);
  const update = activeOperatorId ? execution.resultUpdates[activeOperatorId] : undefined;
  const page = useResultPage({
    executionId: update?.snapshot ? null : latest.executionId,
    operatorId: activeOperatorId ?? "",
    pageIndex,
    pageSize: PAGE_SIZE,
    resultUpdate: update,
  });
  const agentResult = useRunResult(props.agentRun?.run.id ?? null, props.agentRun?.operatorId ?? null);

  return (
    <ResultsPanel
      open={props.open}
      onToggle={props.onToggle}
      operators={props.operators}
      activeOperatorId={activeOperatorId}
      onSelectOperator={props.onSelectOperator}
      page={activeOperatorId ? (page.data ?? null) : null}
      pageIndex={pageIndex}
      pageSize={PAGE_SIZE}
      totalRows={update?.totalRows ?? page.data?.rowCount ?? 0}
      onPage={setPageIndex}
      loading={!!activeOperatorId && page.isFetching}
      snapshot={update?.snapshot}
      console={activeOperatorId ? (execution.console[activeOperatorId] ?? []) : Object.values(execution.console).flat()}
      errors={activeOperatorId ? errorsForOperator(execution.errors, activeOperatorId) : execution.errors}
      agentRunTab={
        props.agentRun
          ? {
              label: `Agent run #${props.agentRun.run.number}`,
              result: agentResult.data ?? null,
              loading: agentResult.isLoading,
            }
          : undefined
      }
    />
  );
}

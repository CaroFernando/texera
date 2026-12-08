import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import type { LatestExecution, ResultPage } from "@texera-v2/protocol";
import { useEffect, useRef } from "react";
import { getLatestExecution, getResultPage } from "../../lib/api/results";
import type { OperatorResultUpdate } from "./store";

export const latestExecutionQueryKey = (wid: number) => ["v2", "latest-execution", wid] as const;

export const resultPageQueryKey = (
  executionId: number,
  operatorId: string,
  port: number,
  pageIndex: number,
  pageSize: number,
) => ["v2", "result-page", executionId, operatorId, port, pageIndex, pageSize] as const;

export interface UseResultPageOptions {
  executionId: number | null | undefined;
  operatorId: string;
  /** 1-based, as result-service counts pages. */
  pageIndex: number;
  pageSize: number;
  port?: number;
  /** The operator's latest update from the execution store; a change to this page or to the row count refetches. */
  resultUpdate?: OperatorResultUpdate;
}

/**
 * One page of an operator's table output. The page is refetched when the engine marks it dirty or the total row
 * count changes; while a new page loads, the previous one stays on screen.
 */
export function useResultPage({
  executionId,
  operatorId,
  pageIndex,
  pageSize,
  port = 0,
  resultUpdate,
}: UseResultPageOptions) {
  const queryClient = useQueryClient();
  const enabled = executionId !== null && executionId !== undefined && pageIndex >= 1 && pageSize > 0;
  const key =
    executionId === null || executionId === undefined
      ? (["v2", "result-page", "none"] as const)
      : resultPageQueryKey(executionId, operatorId, port, pageIndex, pageSize);

  const query = useQuery<ResultPage>({
    queryKey: key,
    queryFn: () => getResultPage(executionId as number, operatorId, { port, pageIndex, pageSize }),
    enabled,
    placeholderData: keepPreviousData,
  });

  const dirtyPages = resultUpdate?.dirtyPages;
  const totalRows = resultUpdate?.totalRows;
  const previous = useRef({ dirtyPages, totalRows });
  useEffect(() => {
    const before = previous.current;
    previous.current = { dirtyPages, totalRows };
    if (executionId === null || executionId === undefined) return;
    const pageChanged = dirtyPages !== before.dirtyPages && (dirtyPages?.includes(pageIndex) ?? false);
    const countChanged = totalRows !== before.totalRows;
    if (pageChanged || countChanged) {
      void queryClient.invalidateQueries({
        queryKey: resultPageQueryKey(executionId, operatorId, port, pageIndex, pageSize),
      });
    }
  }, [executionId, operatorId, port, pageIndex, pageSize, dirtyPages, totalRows, queryClient]);

  return query;
}

/**
 * The execution to show results for: the one the store knows (a run in this session), otherwise the workflow's latest
 * execution from result-service, so results survive a reload. Not queried while the store already has one.
 *
 * While a run is in flight the server value is ignored: it names the previous execution, which must not show during
 * the new run. `useExecution.run` also drops the cached value when a run is requested.
 */
export function useLatestExecution(wid: number, storeExecutionId: number | null, runInFlight = false) {
  const query = useQuery<LatestExecution | null>({
    queryKey: latestExecutionQueryKey(wid),
    queryFn: () => getLatestExecution(wid),
    enabled: storeExecutionId === null && !runInFlight,
  });
  const serverId = runInFlight ? null : (query.data?.eid ?? null);
  return { ...query, executionId: storeExecutionId ?? serverId };
}

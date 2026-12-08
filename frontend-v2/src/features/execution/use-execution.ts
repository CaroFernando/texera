import { useQueryClient } from "@tanstack/react-query";
import { ENGINE_VERSION, toLogicalPlan, yDocToWorkflow, type WorkflowExecuteRequest } from "@texera-v2/protocol";
import { useCallback, useEffect, useRef, useState } from "react";
import type * as Y from "yjs";
import type { StoreApi } from "zustand/vanilla";
import { createExecutionStore, useExecutionStore, type ExecutionData, type ExecutionStore } from "./store";
import { latestExecutionQueryKey } from "./use-result-page";
import { createWsapiClient, type WsapiClient, type WsapiClientOptions } from "./wsapi-client";

export const RUN_EXECUTION_NAME = "Run from Texera v2";

export interface UseExecutionOptions {
  wid: number;
  uid: number;
  /** Selected computing unit. Nothing connects until one is chosen. */
  cuid: number | null | undefined;
  token: string | null;
  /** The workflow document the run is built from (plan and settings are read at run time). */
  doc: Y.Doc;
  /** Warehouse to run with (see useSelectedWarehouse). Sent with the execute request when set. */
  warehouseId?: number | null;
  /** The deployment's warehouse flag (useSelectedWarehouse().enabled). When true, a run needs a warehouse. */
  warehouseEnabled?: boolean;
  /** Overrides for the socket (tests use a fake WebSocket; `url` picks another endpoint). */
  transport?: Pick<WsapiClientOptions, "url" | "WebSocketImpl">;
}

export interface UseExecutionResult extends ExecutionData {
  /** Whether a run can be requested now: connected, a computing unit and (when required) a warehouse are set, and no run is in flight. */
  canRun: boolean;
  /** True when the deployment requires a warehouse and none is selected; the engine would refuse the run. */
  warehouseRequired: boolean;
  /** Runs the whole workflow, or only what `targetOperatorId` needs. Returns false when it cannot be sent. */
  run(targetOperatorId?: string): boolean;
  pause(): boolean;
  resume(): boolean;
  /** Kills the running execution. */
  stop(): boolean;
  /** The store, for components that subscribe to slices with `useExecutionStore`. */
  store: StoreApi<ExecutionStore>;
}

export interface BuildExecuteRequestOptions {
  computingUnitId: number;
  targetOperatorId?: string;
  warehouseId?: number | null;
}

/** Builds the execute request for a Y.Doc, the same way the Angular frontend does. */
export function buildExecuteRequest(doc: Y.Doc, opts: BuildExecuteRequestOptions): WorkflowExecuteRequest {
  const content = yDocToWorkflow(doc);
  const request: WorkflowExecuteRequest = {
    executionName: RUN_EXECUTION_NAME,
    engineVersion: ENGINE_VERSION,
    logicalPlan: toLogicalPlan(content, opts.targetOperatorId),
    workflowSettings: content.settings,
    emailNotificationEnabled: false,
    computingUnitId: opts.computingUnitId,
  };
  if (opts.warehouseId !== undefined && opts.warehouseId !== null) request.warehouseId = opts.warehouseId;
  return request;
}

/**
 * Runs a workflow on a computing unit over /wsapi and exposes the execution state. The socket is open only while a
 * computing unit is selected; state is kept per hook instance (one per workflow canvas).
 */
export function useExecution(opts: UseExecutionOptions): UseExecutionResult {
  const { wid, uid, cuid, token, doc, transport, warehouseId, warehouseEnabled } = opts;
  const queryClient = useQueryClient();
  // One store per hook instance. Callers remount per workflow (key the component by wid) so runs never leak across workflows.
  const [store] = useState(() => createExecutionStore());
  const clientRef = useRef<WsapiClient | null>(null);
  const docRef = useRef(doc);
  useEffect(() => {
    docRef.current = doc;
  }, [doc]);

  const url = transport?.url;
  const WebSocketImpl = transport?.WebSocketImpl;

  useEffect(() => {
    if (cuid === null || cuid === undefined || !token) {
      store.getState().setConnection("closed");
      return;
    }
    const client = createWsapiClient({ wid, uid, cuid, token, url, WebSocketImpl });
    clientRef.current = client;
    const offEvent = client.onEvent(event => store.getState().dispatch(event));
    const offStatus = client.onStatus(status => store.getState().setConnection(status));
    return () => {
      offEvent();
      offStatus();
      client.close();
      if (clientRef.current === client) clientRef.current = null;
      store.getState().setConnection("closed");
    };
  }, [store, wid, uid, cuid, token, url, WebSocketImpl]);

  const state = useExecutionStore(store, s => s);
  const connected = state.connection === "connected";
  const warehouseRequired = warehouseEnabled === true && (warehouseId === null || warehouseId === undefined);
  const canRun = connected && cuid !== null && cuid !== undefined && !warehouseRequired && !state.runInFlight;

  const run = useCallback(
    (targetOperatorId?: string) => {
      const client = clientRef.current;
      if (!client || cuid === null || cuid === undefined) return false;
      if (store.getState().connection !== "connected" || store.getState().runInFlight) return false;
      if (warehouseRequired) return false;

      const request = buildExecuteRequest(docRef.current, {
        computingUnitId: cuid,
        targetOperatorId,
        warehouseId,
      });
      // The cached latest execution names the previous run; drop it so nothing shows it during this one.
      queryClient.removeQueries({ queryKey: latestExecutionQueryKey(wid) });
      store.getState().beginRun();
      const sent = client.send({ type: "WorkflowExecuteRequest", ...request });
      if (!sent) store.getState().cancelRun();
      return sent;
    },
    [store, wid, cuid, warehouseId, warehouseRequired, queryClient],
  );

  const pause = useCallback(() => clientRef.current?.send({ type: "WorkflowPauseRequest" }) ?? false, []);
  const resume = useCallback(() => clientRef.current?.send({ type: "WorkflowResumeRequest" }) ?? false, []);
  const stop = useCallback(() => clientRef.current?.send({ type: "WorkflowKillRequest" }) ?? false, []);

  return { ...state, canRun, warehouseRequired, run, pause, resume, stop, store };
}

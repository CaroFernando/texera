import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import {
  EMPTY_WORKFLOW_CONTENT,
  addOperator,
  toLogicalPlan,
  workflowToYDoc,
  yDocToWorkflow,
  type OperatorPredicate,
  type WorkflowContent,
  type WsapiRequest,
} from "@texera-v2/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ReactNode } from "react";
import { latestExecutionQueryKey } from "./use-result-page";
import { buildExecuteRequest, useExecution, type UseExecutionOptions } from "./use-execution";
import type { WsapiSocketLike } from "./wsapi-client";

const OPEN = 1;
const CLOSED = 3;

class FakeSocket implements WsapiSocketLike {
  static instances: FakeSocket[] = [];
  readyState = 0;
  sent: WsapiRequest[] = [];
  onopen: ((ev: Event) => void) | null = null;
  onclose: ((ev: { code: number }) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;

  readonly url: string;

  constructor(url: string) {
    this.url = url;
    FakeSocket.instances.push(this);
  }
  send(data: string) {
    this.sent.push(JSON.parse(data) as WsapiRequest);
  }
  close() {
    this.readyState = CLOSED;
  }
  open() {
    this.readyState = OPEN;
    this.onopen?.(new Event("open"));
  }
  receive(event: unknown) {
    this.onmessage?.({ data: JSON.stringify(event) });
  }
}

const op = (id: string, over: Partial<OperatorPredicate> = {}): OperatorPredicate => ({
  operatorID: id,
  operatorType: id.split("-")[0],
  operatorVersion: "1",
  operatorProperties: { limit: 10 },
  inputPorts: [{ portID: "input-0" }] as OperatorPredicate["inputPorts"],
  outputPorts: [{ portID: "output-0" }] as OperatorPredicate["outputPorts"],
  showAdvanced: false,
  ...over,
});

const content: WorkflowContent = {
  ...structuredClone(EMPTY_WORKFLOW_CONTENT),
  operators: [op("Scan-1"), op("Limit-1")],
  operatorPositions: { "Scan-1": { x: 0, y: 0 }, "Limit-1": { x: 1, y: 0 } },
  links: [
    {
      linkID: "l1",
      source: { operatorID: "Scan-1", portID: "output-0" },
      target: { operatorID: "Limit-1", portID: "input-0" },
    },
  ],
  settings: { dataTransferBatchSize: 400, executionMode: "PIPELINED" },
};

const transport = { url: "ws://host.test/wsapi/workflow-websocket", WebSocketImpl: FakeSocket };

function setup(overrides: Partial<UseExecutionOptions> = {}, doc = workflowToYDoc(content)) {
  const opts: UseExecutionOptions = { wid: 5, uid: 1, cuid: 3, token: "tok", doc, transport, ...overrides };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const hook = renderHook((props: UseExecutionOptions) => useExecution(props), { initialProps: opts, wrapper });
  return { hook, socket: () => FakeSocket.instances[FakeSocket.instances.length - 1]!, doc, client };
}

function connect(socket: FakeSocket) {
  act(() => socket.open());
}

function sentOfType(socket: FakeSocket, type: WsapiRequest["type"]) {
  return socket.sent.filter(r => r.type === type);
}

describe("useExecution", () => {
  beforeEach(() => {
    FakeSocket.instances = [];
  });

  afterEach(() => {
    FakeSocket.instances = [];
  });

  describe("connection", () => {
    it("does not open a socket until a computing unit is selected", () => {
      const { hook } = setup({ cuid: null });
      expect(FakeSocket.instances).toHaveLength(0);
      expect(hook.result.current.connection).toBe("closed");
      expect(hook.result.current.canRun).toBe(false);
    });

    it("does not open a socket without a token", () => {
      setup({ token: null });
      expect(FakeSocket.instances).toHaveLength(0);
    });

    it("opens a socket for the selected computing unit and reports connected", () => {
      const { hook, socket } = setup();
      expect(new URL(socket().url).searchParams.get("cuid")).toBe("3");
      connect(socket());
      expect(hook.result.current.connection).toBe("connected");
      expect(hook.result.current.canRun).toBe(true);
    });

    it("closes the socket on unmount", () => {
      const { hook, socket } = setup();
      connect(socket());
      hook.unmount();
      expect(socket().readyState).toBe(CLOSED);
    });

    it("reconnects with the new computing unit when it changes", () => {
      const { hook } = setup();
      connect(FakeSocket.instances[0]!);
      hook.rerender({ wid: 5, uid: 1, cuid: 4, token: "tok", doc: workflowToYDoc(content), transport });
      expect(FakeSocket.instances).toHaveLength(2);
      expect(FakeSocket.instances[0]!.readyState).toBe(CLOSED);
      expect(new URL(FakeSocket.instances[1]!.url).searchParams.get("cuid")).toBe("4");
    });
  });

  describe("run", () => {
    it("sends the execute request built from the Y.Doc", () => {
      const { hook, socket, doc } = setup();
      connect(socket());
      act(() => {
        expect(hook.result.current.run()).toBe(true);
      });

      const [request] = sentOfType(socket(), "WorkflowExecuteRequest") as Extract<
        WsapiRequest,
        { type: "WorkflowExecuteRequest" }
      >[];
      expect(request).toEqual({
        type: "WorkflowExecuteRequest",
        executionName: "Run from Texera v2",
        engineVersion: "texera-v2",
        logicalPlan: toLogicalPlan(yDocToWorkflow(doc)),
        workflowSettings: content.settings,
        emailNotificationEnabled: false,
        computingUnitId: 3,
      });
    });

    it("builds a plan for only the target operator when one is given", () => {
      const { hook, socket, doc } = setup();
      connect(socket());
      act(() => {
        hook.result.current.run("Scan-1");
      });
      const request = sentOfType(socket(), "WorkflowExecuteRequest")[0] as { logicalPlan: unknown };
      expect(request.logicalPlan).toEqual(toLogicalPlan(yDocToWorkflow(doc), "Scan-1"));
      expect((request.logicalPlan as { operators: unknown[] }).operators).toHaveLength(1);
    });

    it("reads the document at run time, so edits made after the hook mounted are included", () => {
      const doc = workflowToYDoc(content);
      const { hook, socket } = setup({}, doc);
      connect(socket());
      act(() => {
        addOperator(doc, op("Extra-1"), { x: 2, y: 0 });
      });
      act(() => {
        hook.result.current.run();
      });
      const request = sentOfType(socket(), "WorkflowExecuteRequest")[0] as { logicalPlan: { operators: unknown[] } };
      expect(request.logicalPlan.operators).toHaveLength(3);
    });

    it("is refused while disconnected", () => {
      const { hook, socket } = setup();
      expect(hook.result.current.run()).toBe(false);
      expect(socket().sent).toEqual([]);
    });

    it("is refused when no computing unit is selected", () => {
      const { hook } = setup({ cuid: null });
      expect(hook.result.current.run()).toBe(false);
    });

    it("is refused while a run is in flight and allowed again once the engine finishes", () => {
      const { hook, socket } = setup();
      connect(socket());
      act(() => {
        hook.result.current.run();
      });
      expect(hook.result.current.canRun).toBe(false);
      act(() => {
        expect(hook.result.current.run()).toBe(false);
      });
      expect(sentOfType(socket(), "WorkflowExecuteRequest")).toHaveLength(1);

      act(() => socket().receive({ type: "WorkflowStateEvent", state: "Completed" }));
      expect(hook.result.current.canRun).toBe(true);
    });

    it("clears the previous run's results, errors and console before sending", () => {
      const { hook, socket } = setup();
      connect(socket());
      act(() => {
        socket().receive({
          type: "WorkflowErrorEvent",
          fatalErrors: [
            {
              message: "old",
              details: "",
              operatorId: "Limit-1",
              workerId: "w",
              type: { name: "X" },
              timestamp: { seconds: 1, nanos: 0 },
            },
          ],
        });
      });
      expect(hook.result.current.errors).toHaveLength(1);
      act(() => {
        hook.result.current.run();
      });
      expect(hook.result.current.errors).toEqual([]);
      expect(hook.result.current.runInFlight).toBe(true);
    });

    it("reports the run start time", () => {
      const { hook, socket } = setup();
      connect(socket());
      act(() => {
        hook.result.current.run();
      });
      expect(hook.result.current.startedAt).toBeTypeOf("number");
    });
  });

  describe("controls", () => {
    it("pause, resume and stop send their requests while connected", () => {
      const { hook, socket } = setup();
      connect(socket());
      act(() => {
        expect(hook.result.current.pause()).toBe(true);
        expect(hook.result.current.resume()).toBe(true);
        expect(hook.result.current.stop()).toBe(true);
      });
      expect(socket().sent.filter(r => r.type !== "HeartBeatRequest")).toEqual([
        { type: "WorkflowPauseRequest" },
        { type: "WorkflowResumeRequest" },
        { type: "WorkflowKillRequest" },
      ]);
    });

    it("controls are no-ops while disconnected", () => {
      const { hook, socket } = setup();
      expect(hook.result.current.pause()).toBe(false);
      expect(hook.result.current.resume()).toBe(false);
      expect(hook.result.current.stop()).toBe(false);
      expect(socket().sent).toEqual([]);
    });
  });

  it("exposes the state of the socket's events", () => {
    const { hook, socket } = setup();
    connect(socket());
    act(() => {
      socket().receive({ type: "WorkflowStateEvent", state: "Running" });
      socket().receive({ type: "ClusterStatusUpdateEvent", numWorkers: 2 });
    });
    expect(hook.result.current.executionState).toBe("Running");
    expect(hook.result.current.numWorkers).toBe(2);
  });
});

describe("buildExecuteRequest", () => {
  it("targets the whole workflow when no operator is given", () => {
    const doc = workflowToYDoc(content);
    const request = buildExecuteRequest(doc, { computingUnitId: 9 });
    expect(request.computingUnitId).toBe(9);
    expect(request.logicalPlan.operators).toHaveLength(2);
  });
});

describe("warehouse", () => {
  beforeEach(() => {
    FakeSocket.instances = [];
  });

  it("includes warehouseId in the execute request when one is set", () => {
    const { hook, socket } = setup({ warehouseId: 4 });
    connect(socket());
    act(() => {
      hook.result.current.run();
    });
    expect(sentOfType(socket(), "WorkflowExecuteRequest")[0]).toMatchObject({ warehouseId: 4 });
  });

  it.each([
    ["null", null],
    ["undefined", undefined],
  ])("omits warehouseId from the request when it is %s", (_label, warehouseId) => {
    const { hook, socket } = setup({ warehouseId });
    connect(socket());
    act(() => {
      hook.result.current.run();
    });
    expect(sentOfType(socket(), "WorkflowExecuteRequest")[0]).not.toHaveProperty("warehouseId");
  });

  it("requires a warehouse when the deployment enables them and none is selected", () => {
    const { hook, socket } = setup({ warehouseEnabled: true, warehouseId: null });
    connect(socket());
    expect(hook.result.current.warehouseRequired).toBe(true);
    expect(hook.result.current.canRun).toBe(false);
    act(() => {
      expect(hook.result.current.run()).toBe(false);
    });
    expect(sentOfType(socket(), "WorkflowExecuteRequest")).toHaveLength(0);
  });

  it("allows runs once a warehouse is selected", () => {
    const { hook, socket } = setup({ warehouseEnabled: true, warehouseId: 4 });
    connect(socket());
    expect(hook.result.current.warehouseRequired).toBe(false);
    expect(hook.result.current.canRun).toBe(true);
  });

  it("does not require a warehouse when the deployment has them disabled", () => {
    const { hook, socket } = setup({ warehouseEnabled: false, warehouseId: null });
    connect(socket());
    expect(hook.result.current.warehouseRequired).toBe(false);
    expect(hook.result.current.canRun).toBe(true);
  });

  it("does not require a warehouse while the status is still unknown", () => {
    const { hook, socket } = setup({ warehouseId: null });
    connect(socket());
    expect(hook.result.current.warehouseRequired).toBe(false);
  });

  it("builds the request with the warehouse via buildExecuteRequest", () => {
    const request = buildExecuteRequest(workflowToYDoc(content), { computingUnitId: 2, warehouseId: 8 });
    expect(request.warehouseId).toBe(8);
  });
});

describe("run clears the previous execution", () => {
  beforeEach(() => {
    FakeSocket.instances = [];
  });

  it("removes the cached latest execution of the workflow when a run is requested", () => {
    const { hook, socket, client } = setup();
    client.setQueryData(latestExecutionQueryKey(5), { eid: 1 });
    connect(socket());
    act(() => {
      hook.result.current.run();
    });
    expect(client.getQueryData(latestExecutionQueryKey(5))).toBeUndefined();
  });

  it("keeps the cache when the run is refused", () => {
    const { hook, client } = setup({ cuid: null });
    client.setQueryData(latestExecutionQueryKey(5), { eid: 1 });
    act(() => {
      expect(hook.result.current.run()).toBe(false);
    });
    expect(client.getQueryData(latestExecutionQueryKey(5))).toEqual({ eid: 1 });
  });
});

describe("warehouse disabled in the deployment", () => {
  beforeEach(() => {
    FakeSocket.instances = [];
  });

  it("sends no warehouseId when warehouses are disabled and none is selected", () => {
    const { hook, socket } = setup({ warehouseEnabled: false, warehouseId: null });
    connect(socket());
    act(() => {
      expect(hook.result.current.run()).toBe(true);
    });
    const request = sentOfType(socket(), "WorkflowExecuteRequest")[0] as object;
    expect(request).not.toHaveProperty("warehouseId");
  });

  it("sends no warehouseId when disabled and the selection is undefined", () => {
    const { hook, socket } = setup({ warehouseEnabled: false });
    connect(socket());
    act(() => {
      hook.result.current.run();
    });
    expect(sentOfType(socket(), "WorkflowExecuteRequest")[0]).not.toHaveProperty("warehouseId");
  });
});

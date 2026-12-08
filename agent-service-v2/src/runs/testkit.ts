import {
  DEFAULT_AUTONOMY,
  workflowTopic,
  type AutonomySettings,
  type ServerFrame,
  type WorkflowContent,
} from "@texera-v2/protocol";
import { createEventHub, type HubClient } from "../events/hub";
import { operator, workflow } from "../collab/fixtures";
import { fakeWorkflowTexera, ANA, ANA_TOKEN, CHAT_ID, MSG_ID, TURN_ID, WID, BEN_TOKEN } from "../proposals/testkit";
import { createMemoryRunRepo, type RunRepo } from "./repo";
import type { RunExecutionInput, RunExecutor, RunOutcome } from "./executor";
import { createRunService, type RunService } from "./service";
import type { RunRequestInput } from "./port";
import type { WarehouseResolver } from "./warehouse";
import type { CuLister } from "./executor";
import type { CollabState } from "../collab/server";

export { ANA, ANA_TOKEN, BEN_TOKEN, CHAT_ID, MSG_ID, TURN_ID, WID };

export const OK_OUTCOME: RunOutcome = {
  status: "completed",
  operators: {
    a: {
      state: "Completed",
      inputTuples: 0,
      outputTuples: 3,
      totalRowCount: 3,
      error: null,
      resultMode: "table",
      warnings: [],
    },
    b: {
      state: "Completed",
      inputTuples: 3,
      outputTuples: 0,
      totalRowCount: null,
      error: null,
      resultMode: null,
      warnings: [],
    },
  },
  results: { a: { resultMode: "table", rows: [{ x: 1 }, { x: 2 }, { x: 3 }], totalRowCount: 3, truncated: false } },
  errors: [],
};

/** Executor stand-in: `next` decides each answer; calls are recorded with the signal they were given. */
export function fakeExecutor(next?: (input: RunExecutionInput, signal?: AbortSignal) => Promise<RunOutcome>) {
  const calls: { input: RunExecutionInput; token: string; signal?: AbortSignal }[] = [];
  const executor: RunExecutor = {
    async execute(input, token, signal) {
      calls.push({ input, token, signal });
      return next ? next(input, signal) : structuredClone(OK_OUTCOME);
    },
  };
  return { executor, calls };
}

export function contentWithTwoOps(): WorkflowContent {
  return workflow({ operators: [operator("a"), operator("b")] });
}

export interface RunHarness {
  service: RunService;
  repo: RunRepo;
  frames: ServerFrame[];
  attached: { messageId: string; runId: string }[];
  systemMessages: string[];
  texera: ReturnType<typeof fakeWorkflowTexera>;
  settings: AutonomySettings;
  exec: ReturnType<typeof fakeExecutor>;
  endedHandlers: { status: string; threadRootId: string | null; token: string }[];
  /** Computing units the test user may run on (mutable; defaults to [7]). */
  cu: { usable: number[] };
}

export function runHarness(
  opts: {
    executor?: (input: RunExecutionInput, signal?: AbortSignal) => Promise<RunOutcome>;
    cuid?: number | null;
    warehouse?: WarehouseResolver;
    usableCuids?: CuLister;
    collabState?: Pick<CollabState, "rooms">;
  } = {},
): RunHarness {
  const hub = createEventHub();
  const frames: ServerFrame[] = [];
  const sink: HubClient = { send: f => frames.push(f) };
  hub.subscribe(workflowTopic(WID), sink);
  const attached: { messageId: string; runId: string }[] = [];
  const systemMessages: string[] = [];
  const texera = fakeWorkflowTexera(contentWithTwoOps());
  const settings: AutonomySettings = structuredClone(DEFAULT_AUTONOMY);
  const exec = fakeExecutor(opts.executor);
  const repo = createMemoryRunRepo();
  const cu = { usable: [7] };
  const service = createRunService({
    repo,
    executor: exec.executor,
    cu: async (_token, requested) => (requested !== undefined ? requested : opts.cuid === undefined ? 7 : opts.cuid),
    settings: async () => structuredClone(settings),
    texera: texera.texera,
    warehouse: opts.warehouse,
    usableCuids: opts.usableCuids ?? (async () => cu.usable),
    collabState: opts.collabState,
    chat: {
      async postSystem(_chatId, text) {
        systemMessages.push(text);
      },
      async attachRun(messageId, runId) {
        attached.push({ messageId, runId });
      },
    },
    hub,
    timeoutSeconds: 300,
  });
  const endedHandlers: RunHarness["endedHandlers"] = [];
  service.onRunEnded((run, ctx) => {
    endedHandlers.push({ status: run.status, threadRootId: ctx.threadRootId, token: ctx.token });
  });
  return { service, repo, frames, attached, systemMessages, texera, settings, exec, endedHandlers, cu };
}

export function requestOf(h: RunHarness, overrides: Partial<RunRequestInput> = {}): RunRequestInput {
  return {
    wid: WID,
    chatId: CHAT_ID,
    turnId: TURN_ID,
    messageId: MSG_ID,
    threadRootId: null,
    agent: { handle: "texera", name: "Texera" },
    requestedBy: { uid: ANA.uid, name: ANA.name },
    token: ANA_TOKEN,
    reason: "check the counts",
    targetOperatorIds: [],
    content: structuredClone(h.texera.state.content),
    ...overrides,
  };
}

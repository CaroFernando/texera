/**
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

/**
 * Rendering cost of execution status updates on the real workflow editor.
 *
 * Mounts WorkflowEditorComponent in real Chromium, adds N operators, and
 * replays execution status rounds through WorkflowStatusService.setExternalStatus,
 * the same split-and-emit path a websocket OperatorStatisticsUpdateEvent takes.
 * Each round therefore drives both editor subscriptions: changeOperatorState and
 * changeOperatorStatistics for every operator.
 *
 * Not a correctness test and not part of CI: it lives in a `.perf.spec.ts` file,
 * which only the `test-perf` target picks up. Run with
 *
 *   npx ng run gui:test-perf
 *
 * Results are printed as one `CANVAS_PERF {...}` JSON line per configuration.
 */

import { ComponentFixture, TestBed } from "@angular/core/testing";
import * as joint from "jointjs";
import { cdp } from "vitest/browser";
// types only: the Playwright provider augments vitest's CDPSession with send()
import type {} from "@vitest/browser-playwright";

import { WorkflowEditorComponent } from "./workflow-editor.component";
import { workflowEditorTestImports, workflowEditorTestProviders } from "./workflow-editor.test-utils";
import { WorkflowActionService } from "../../service/workflow-graph/model/workflow-action.service";
import { WorkflowStatusService } from "../../service/workflow-status/workflow-status.service";
import { JointUIService } from "../../service/joint-ui/joint-ui.service";
import { OperatorLink, OperatorPredicate, Point } from "../../types/workflow-common.interface";
import { OperatorRuntimeStatus, OperatorState } from "../../types/execute-workflow.interface";

/** Workflow sizes to measure. */
const OPERATOR_COUNTS = [30, 100, 300];
/** Chrome CPU slowdown; 4 matches DevTools' "mid-tier mobile" and the frontend-experiments benchmark. */
const CPU_THROTTLING_RATE = 4;
const WARMUP_ROUNDS = 3;
const MEASURED_ROUNDS = 20;
/** Operators per column in the synthetic layout, and operators per linked chain. */
const OPERATORS_PER_COLUMN = 10;
/** A task longer than this blocks input (the Long Tasks / Total Blocking Time threshold). */
const LONG_TASK_MS = 50;
/** Large enough that every operator of the biggest workflow is inside the paper. */
const EDITOR_SIZE = { width: 1600, height: 900 };

type RoundSample = Readonly<{ scriptMs: number; paintedMs: number; blockingMs: number; portRenders: number }>;

/** A one-input, one-output operator, the common shape in Texera workflows. */
function makeOperator(index: number): OperatorPredicate {
  return {
    operatorID: `op-${index}`,
    operatorType: "NlpSentiment",
    operatorVersion: "nlp1",
    operatorProperties: {},
    inputPorts: [{ portID: "input-0" }],
    outputPorts: [{ portID: "output-0" }],
    showAdvanced: false,
    isDisabled: false,
  };
}

/** Columns of OPERATORS_PER_COLUMN operators; each column is one linked chain. */
function makeWorkflow(count: number): {
  operators: { op: OperatorPredicate; pos: Point }[];
  links: OperatorLink[];
} {
  const operators = Array.from({ length: count }, (_, i) => ({
    op: makeOperator(i),
    pos: { x: Math.floor(i / OPERATORS_PER_COLUMN) * 220, y: (i % OPERATORS_PER_COLUMN) * 90 },
  }));
  const links: OperatorLink[] = [];
  for (let i = 0; i + 1 < count; i++) {
    if ((i + 1) % OPERATORS_PER_COLUMN === 0) continue;
    links.push({
      linkID: `link-${i}`,
      source: { operatorID: `op-${i}`, portID: "output-0" },
      target: { operatorID: `op-${i + 1}`, portID: "input-0" },
    });
  }
  return { operators, links };
}

/** One execution status snapshot: every operator running, with counts that change every round. */
function makeStatusRound(count: number, round: number): Record<string, OperatorRuntimeStatus> {
  const status: Record<string, OperatorRuntimeStatus> = {};
  for (let i = 0; i < count; i++) {
    const rows = (round + 1) * 1000 + i;
    status[`op-${i}`] = {
      operatorState: OperatorState.Running,
      aggregatedInputRowCount: rows,
      aggregatedOutputRowCount: rows,
      inputPortMetrics: { "0": rows },
      outputPortMetrics: { "0": rows },
      numWorkers: 2,
    };
  }
  return status;
}

/**
 * Resolves right after the browser has run style, layout and paint for the pending DOM changes:
 * a message posted from a requestAnimationFrame callback is delivered after that frame renders.
 */
function afterPaint(): Promise<void> {
  return new Promise(resolve =>
    requestAnimationFrame(() => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => resolve();
      channel.port2.postMessage(undefined);
    })
  );
}

function percentile(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

function summarize(samples: RoundSample[]) {
  const script = samples.map(s => s.scriptMs).sort((a, b) => a - b);
  const painted = samples.map(s => s.paintedMs).sort((a, b) => a - b);
  const round = (n: number) => Math.round(n * 10) / 10;
  return {
    scriptMedianMs: round(percentile(script, 50)),
    scriptP95Ms: round(percentile(script, 95)),
    paintedMedianMs: round(percentile(painted, 50)),
    paintedP95Ms: round(percentile(painted, 95)),
    // Total Blocking Time per round: long-task time beyond LONG_TASK_MS, averaged over the measured rounds
    blockingPerRoundMs: round(samples.reduce((sum, s) => sum + s.blockingMs, 0) / samples.length),
    portRendersPerRound: Math.round(samples.reduce((sum, s) => sum + s.portRenders, 0) / samples.length),
  };
}

describe("WorkflowEditorComponent - execution status rendering cost", () => {
  let fixture: ComponentFixture<WorkflowEditorComponent>;
  let workflowActionService: WorkflowActionService;
  let workflowStatusService: WorkflowStatusService;
  let jointUIService: JointUIService;

  // Counts how often JointJS rebuilds an operator's port DOM; each portProp() call triggers one.
  let portRenders = 0;
  const elementViewPrototype = joint.dia.ElementView.prototype as unknown as { _renderPorts: () => void };
  const originalRenderPorts = elementViewPrototype._renderPorts;

  beforeAll(async () => {
    elementViewPrototype._renderPorts = function (this: unknown) {
      portRenders++;
      return originalRenderPorts.call(this);
    };
    await cdp().send("Emulation.setCPUThrottlingRate", { rate: CPU_THROTTLING_RATE });
  });

  afterAll(async () => {
    elementViewPrototype._renderPorts = originalRenderPorts;
    await cdp().send("Emulation.setCPUThrottlingRate", { rate: 1 });
  });

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: workflowEditorTestImports,
      providers: workflowEditorTestProviders,
    }).compileComponents();
    fixture = TestBed.createComponent(WorkflowEditorComponent);
    const host = fixture.nativeElement as HTMLElement;
    host.style.display = "block";
    host.style.width = `${EDITOR_SIZE.width}px`;
    host.style.height = `${EDITOR_SIZE.height}px`;
    workflowActionService = TestBed.inject(WorkflowActionService);
    workflowStatusService = TestBed.inject(WorkflowStatusService);
    jointUIService = TestBed.inject(JointUIService);
    fixture.detectChanges();
  });

  afterEach(() => fixture.destroy());

  /**
   * Runs warm-up plus measured rounds of `update`. Per round: the synchronous script time, the
   * time until the browser has painted the result, the input blocking it caused (from the Long
   * Tasks API), and how many times JointJS rebuilt an operator's ports.
   */
  async function measure(update: (round: number) => void): Promise<RoundSample[]> {
    const samples: RoundSample[] = [];
    let longTasks: PerformanceEntry[] = [];
    const observer = new PerformanceObserver(list => longTasks.push(...list.getEntries()));
    observer.observe({ type: "longtask" });
    try {
      for (let round = 0; round < WARMUP_ROUNDS + MEASURED_ROUNDS; round++) {
        await afterPaint();
        observer.takeRecords();
        longTasks = [];
        portRenders = 0;
        const start = performance.now();
        update(round);
        const scriptMs = performance.now() - start;
        await afterPaint();
        const paintedMs = performance.now() - start;
        longTasks.push(...observer.takeRecords());
        const blockingMs = longTasks
          .filter(task => task.startTime + task.duration >= start)
          .reduce((sum, task) => sum + Math.max(0, task.duration - LONG_TASK_MS), 0);
        if (round >= WARMUP_ROUNDS) samples.push({ scriptMs, paintedMs, blockingMs, portRenders });
      }
    } finally {
      observer.disconnect();
    }
    return samples;
  }

  for (const count of OPERATOR_COUNTS) {
    it(`replays execution status rounds on ${count} operators`, async () => {
      const { operators, links } = makeWorkflow(count);
      workflowActionService.addOperatorsAndLinks(operators, links);
      await afterPaint();
      const paper = fixture.componentInstance.paper;
      expect(paper.model.getElements().length).toBe(count);

      // the full path: one websocket statistics event, i.e. state then statistics for every operator
      const full = await measure(round => workflowStatusService.setExternalStatus(makeStatusRound(count, round)));

      // each half alone, through the same JointUIService calls the editor's subscriptions make
      const stateOnly = await measure(round => {
        const state = round % 2 === 0 ? OperatorState.Running : OperatorState.Ready;
        operators.forEach(({ op }) => jointUIService.changeOperatorState(paper, op.operatorID, state));
      });
      const statisticsOnly = await measure(round => {
        const status = makeStatusRound(count, round);
        operators.forEach(({ op }) =>
          jointUIService.changeOperatorStatistics(paper, op.operatorID, status[op.operatorID])
        );
      });

      const result = {
        operators: count,
        links: links.length,
        cpuThrottlingRate: CPU_THROTTLING_RATE,
        rounds: MEASURED_ROUNDS,
        full: summarize(full),
        stateOnly: summarize(stateOnly),
        statisticsOnly: summarize(statisticsOnly),
      };
      console.log(`CANVAS_PERF ${JSON.stringify(result)}`);
      expect(full.length).toBe(MEASURED_ROUNDS);
    }, 300_000);
  }
});

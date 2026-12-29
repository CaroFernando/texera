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

import { ApplicationRef } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { HttpClientTestingModule } from "@angular/common/http/testing";
import { By } from "@angular/platform-browser";
import { NoopAnimationsModule } from "@angular/platform-browser/animations";
import { NzModalComponent, NzModalService } from "ng-zorro-antd/modal";
import { MarkdownModule } from "ngx-markdown";
import { BehaviorSubject, Observable, Subject, of, throwError } from "rxjs";
import { AgentChatComponent } from "./agent-chat.component";
import { ReActStepDetailModalComponent } from "../react-step-detail-modal/react-step-detail-modal.component";
import { AgentInfo, AgentService, AgentSettingsApi } from "../../../../service/agent/agent.service";
import { AgentState, PendingReview, ReActStep } from "../../../../service/agent/agent-types";
import { WorkflowActionService } from "../../../../service/workflow-graph/model/workflow-action.service";
import { NotificationService } from "../../../../../common/service/notification/notification.service";
import { WorkflowPersistService } from "../../../../../common/service/workflow-persist/workflow-persist.service";
import { Workflow } from "../../../../../common/type/workflow";
import { commonTestProviders } from "../../../../../common/testing/test-utils";
import { ReviewCanvasService, ReviewCanvasState } from "../../../../service/agent/review-canvas.service";

const AGENT_ID = "agent-1";
/** The workflow open on the canvas in these tests. */
const OPEN_WID = 7;

/**
 * Subject-backed double of AgentService. The component's ngOnInit subscribes to
 * the state / steps / HEAD / workflow streams, so each test drives behavior by
 * calling `next(...)` on the corresponding subject — mirroring how the real
 * service pushes WebSocket updates through BehaviorSubjects.
 */
class MockAgentService {
  public stateSubject = new BehaviorSubject<AgentState>(AgentState.AVAILABLE);
  public stepsSubject = new BehaviorSubject<ReActStep[]>([]);
  public headIdSubject = new BehaviorSubject<string | null>(null);
  public workflowSubject = new BehaviorSubject<Workflow | null>(null);
  public pendingReviewSubject = new BehaviorSubject<PendingReview | null>(null);

  public ensureWorkflowPolling = vi.fn();
  public getPendingReviewObservable = vi.fn(
    (): Observable<PendingReview | null> => this.pendingReviewSubject.asObservable()
  );
  public acceptReview = vi.fn();
  public rejectReview = vi.fn();
  public showReviewHighlight = vi.fn();
  public getAgentState = vi.fn((): Observable<AgentState> => of(this.stateSubject.getValue()));
  public getAgentStateObservable = vi.fn((): Observable<AgentState> => this.stateSubject.asObservable());
  public getReActStepsObservable = vi.fn((): Observable<ReActStep[]> => this.stepsSubject.asObservable());
  public getHeadIdObservable = vi.fn((): Observable<string | null> => this.headIdSubject.asObservable());
  public getWorkflowObservable = vi.fn((): Observable<Workflow | null> => this.workflowSubject.asObservable());
  public setHoveredMessage = vi.fn();
  public sendMessage = vi.fn();
  public stopGeneration = vi.fn();
  public clearMessages = vi.fn();
  public getReActSteps = vi.fn((): Observable<ReActStep[]> => of([]));
  public getSystemInfo = vi.fn(
    (): Observable<{
      systemPrompt: string;
      tools: Array<{ name: string; description: string; inputSchema: any; enabled: boolean }>;
    }> => of({ systemPrompt: "", tools: [] })
  );
  public getAgentSettings = vi.fn((): Observable<AgentSettingsApi> => of({}));
  public getAvailableOperatorTypes = vi.fn((): Observable<Array<{ type: string; description: string }>> => of([]));
  public updateAgentSettings = vi.fn(
    (_agentId: string, settings: Partial<AgentSettingsApi>): Observable<AgentSettingsApi> =>
      of(settings as AgentSettingsApi)
  );
}

function makeAgentInfo(overrides: Partial<AgentInfo> = {}): AgentInfo {
  return {
    id: AGENT_ID,
    name: "Test Agent",
    modelType: "gpt-test",
    isBaselineMode: false,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

function makeStep(overrides: Partial<ReActStep> = {}): ReActStep {
  const messageId = overrides.messageId ?? "m1";
  const stepId = overrides.stepId ?? 0;
  return {
    messageId,
    stepId,
    timestamp: new Date("2026-01-01T00:00:00Z"),
    role: "agent",
    content: "step content",
    isBegin: false,
    isEnd: false,
    id: `${messageId}-${stepId}`,
    ...overrides,
  };
}

describe("AgentChatComponent", () => {
  let fixture: ComponentFixture<AgentChatComponent>;
  let component: AgentChatComponent;
  let agentService: MockAgentService;
  let reloadWorkflow: ReturnType<typeof vi.fn>;
  let modificationLock: {
    enabled: boolean;
    disableWorkflowModification: ReturnType<typeof vi.fn>;
    enableWorkflowModification: ReturnType<typeof vi.fn>;
    checkWorkflowModificationEnabled: ReturnType<typeof vi.fn>;
  };
  let reviewCanvas: {
    state$: BehaviorSubject<ReviewCanvasState>;
    show: ReturnType<typeof vi.fn>;
    hide: ReturnType<typeof vi.fn>;
    isShowing: ReturnType<typeof vi.fn>;
    setLock: ReturnType<typeof vi.fn>;
    redecorate: ReturnType<typeof vi.fn>;
    showChanges: ReturnType<typeof vi.fn>;
    toggleOriginal: ReturnType<typeof vi.fn>;
  };
  /** Owner of the review on the canvas (null: none), and the lock holders, as the canvas service tracks them. */
  let shownOwner: string | null;
  let lockHolders: Map<string, string>;
  const lockReason = (holder = AGENT_ID): string | null => lockHolders.get(holder) ?? null;
  let notification: Record<"success" | "error" | "warning" | "info", ReturnType<typeof vi.fn>>;
  let persist: { setWorkflowPersistFlag: ReturnType<typeof vi.fn> };
  let createObjectURL: ReturnType<typeof vi.fn>;
  let revokeObjectURL: ReturnType<typeof vi.fn>;
  // Originals of the globals we overwrite below, captured so afterEach can restore them
  // (direct assignment is not undone by vi.restoreAllMocks, so they would leak across spec files).
  let origCreateObjectURL: typeof URL.createObjectURL;
  let origRevokeObjectURL: typeof URL.revokeObjectURL;

  beforeEach(async () => {
    // jsdom gap: URL.createObjectURL/revokeObjectURL are not implemented; the
    // component calls them from exportReActSteps.
    origCreateObjectURL = URL.createObjectURL;
    origRevokeObjectURL = URL.revokeObjectURL;
    createObjectURL = vi.fn(() => "blob:mock-url");
    revokeObjectURL = vi.fn();
    (URL as any).createObjectURL = createObjectURL;
    (URL as any).revokeObjectURL = revokeObjectURL;

    agentService = new MockAgentService();
    reloadWorkflow = vi.fn();
    // Stateful like the real lock: enabling a read-only workflow is up to the caller to avoid.
    modificationLock = {
      enabled: true,
      disableWorkflowModification: vi.fn(() => (modificationLock.enabled = false)),
      enableWorkflowModification: vi.fn(() => (modificationLock.enabled = true)),
      checkWorkflowModificationEnabled: vi.fn(() => modificationLock.enabled),
    };
    notification = { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() };
    shownOwner = null;
    lockHolders = new Map();
    reviewCanvas = {
      state$: new BehaviorSubject<ReviewCanvasState>({
        review: null,
        diff: null,
        viewingOriginal: false,
        agentEditing: false,
      }),
      show: vi.fn((_review: unknown, _diff: unknown, owner = "") => (shownOwner = owner)),
      hide: vi.fn((owner?: string) => {
        if (owner === undefined || shownOwner === null || owner === shownOwner) {
          shownOwner = null;
        }
      }),
      isShowing: vi.fn((owner?: string) => shownOwner !== null && (owner === undefined || owner === shownOwner)),
      setLock: vi.fn((holder: string, reason: string | null) =>
        reason ? lockHolders.set(holder, reason) : lockHolders.delete(holder)
      ),
      redecorate: vi.fn(),
      showChanges: vi.fn(),
      toggleOriginal: vi.fn(),
    };
    persist = { setWorkflowPersistFlag: vi.fn() };

    await TestBed.configureTestingModule({
      // MarkdownModule.forRoot() backs the <markdown> elements in the chat
      // bubbles and the system-prompt tab (same wiring as AppModule).
      imports: [AgentChatComponent, HttpClientTestingModule, NoopAnimationsModule, MarkdownModule.forRoot()],
      providers: [
        // The declarative <nz-modal> delegates opening to NzModalService.create(),
        // so the real service is required to render the system-info modal.
        NzModalService,
        { provide: AgentService, useValue: agentService },
        {
          provide: WorkflowActionService,
          useValue: {
            reloadWorkflow,
            ...modificationLock,
            getWorkflowMetadata: () => ({ wid: OPEN_WID }),
            workflowMetaDataChanged: () => new Subject(),
          },
        },
        { provide: NotificationService, useValue: notification },
        { provide: WorkflowPersistService, useValue: persist },
        { provide: ReviewCanvasService, useValue: reviewCanvas },
        ...commonTestProviders,
      ],
    }).compileComponents();
  });

  afterEach(() => {
    // Some tests destroy the fixture themselves; guard against a double-destroy.
    try {
      fixture?.destroy();
    } catch {
      // already destroyed
    }
    fixture = undefined as unknown as ComponentFixture<AgentChatComponent>;
    // The system-info modal renders into the CDK overlay attached to document.body.
    // Clear its contents (rather than removing the container) so document-level queries
    // stay test-local without detaching the element CDK's OverlayContainer caches.
    document.querySelectorAll(".cdk-overlay-container").forEach(el => (el.innerHTML = ""));
    // Restore the globals overwritten by direct assignment in beforeEach.
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
    vi.restoreAllMocks();
  });

  function createComponent(agentInfo: AgentInfo = makeAgentInfo(), isActive = false): AgentChatComponent {
    fixture = TestBed.createComponent(AgentChatComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput("agentInfo", agentInfo);
    fixture.componentRef.setInput("isActive", isActive);
    fixture.detectChanges();
    return component;
  }

  describe("ngOnInit workflow polling", () => {
    it("ensures workflow polling when the agent delegate carries a workflowId", () => {
      createComponent(
        makeAgentInfo({
          delegate: {
            userInfo: { uid: 1, name: "user", email: "user@example.com", role: "REGULAR" },
            workflowId: 42,
          },
        })
      );
      expect(agentService.ensureWorkflowPolling).toHaveBeenCalledWith(AGENT_ID, 42);
    });

    it("does not start polling when there is no delegate", () => {
      createComponent();
      expect(agentService.ensureWorkflowPolling).not.toHaveBeenCalled();
    });
  });

  describe("auto-persist toggling on state transitions", () => {
    it("disables persistence when generation starts and re-enables when it finishes", () => {
      createComponent();
      // Initial AVAILABLE (paired with the startWith(UNAVAILABLE) seed) must not touch the flag.
      expect(persist.setWorkflowPersistFlag).not.toHaveBeenCalled();

      agentService.stateSubject.next(AgentState.GENERATING);
      expect(persist.setWorkflowPersistFlag).toHaveBeenNthCalledWith(1, false);

      // A repeated GENERATING emission must not re-disable.
      agentService.stateSubject.next(AgentState.GENERATING);
      expect(persist.setWorkflowPersistFlag).toHaveBeenCalledTimes(1);

      agentService.stateSubject.next(AgentState.AVAILABLE);
      expect(persist.setWorkflowPersistFlag).toHaveBeenNthCalledWith(2, true);
      expect(persist.setWorkflowPersistFlag).toHaveBeenCalledTimes(2);
    });

    it("re-enables persistence when STOPPING resolves to AVAILABLE", () => {
      createComponent();
      agentService.stateSubject.next(AgentState.GENERATING);
      agentService.stateSubject.next(AgentState.STOPPING);
      expect(persist.setWorkflowPersistFlag).toHaveBeenCalledTimes(1); // only the disable so far

      agentService.stateSubject.next(AgentState.AVAILABLE);
      expect(persist.setWorkflowPersistFlag).toHaveBeenLastCalledWith(true);
    });

    it("re-enables persistence on destroy if it was left disabled", () => {
      createComponent();
      agentService.stateSubject.next(AgentState.GENERATING);
      expect(persist.setWorkflowPersistFlag).toHaveBeenCalledWith(false);

      fixture.destroy();
      expect(persist.setWorkflowPersistFlag).toHaveBeenLastCalledWith(true);
      expect(persist.setWorkflowPersistFlag).toHaveBeenCalledTimes(2);
    });

    it("does not touch the flag on destroy when it was never disabled", () => {
      createComponent();
      fixture.destroy();
      expect(persist.setWorkflowPersistFlag).not.toHaveBeenCalled();
    });
  });

  describe("step subscription and hovered-message tracking", () => {
    it("auto-advances the hover highlight to the latest step on new emissions", () => {
      createComponent();
      const steps = [makeStep({ stepId: 0 }), makeStep({ stepId: 1 }), makeStep({ stepId: 2 })];
      agentService.stepsSubject.next(steps);

      expect(component.agentResponses).toEqual(steps);
      expect(component.hoveredMessageIndex).toBe(2);
      expect(agentService.setHoveredMessage).toHaveBeenLastCalledWith(AGENT_ID, steps[2]);
    });

    it("keeps a manually hovered non-latest step across the next emission", () => {
      createComponent();
      const steps = [makeStep({ stepId: 0 }), makeStep({ stepId: 1 }), makeStep({ stepId: 2 })];
      agentService.stepsSubject.next(steps);

      component.setHoveredMessage(0);
      expect(agentService.setHoveredMessage).toHaveBeenLastCalledWith(AGENT_ID, steps[0]);

      agentService.stepsSubject.next([...steps, makeStep({ stepId: 3 })]);
      expect(component.hoveredMessageIndex).toBe(0);
    });

    it("advances a hover that was sitting on the previous latest step", () => {
      createComponent();
      const steps = [makeStep({ stepId: 0 }), makeStep({ stepId: 1 })];
      agentService.stepsSubject.next(steps);
      expect(component.hoveredMessageIndex).toBe(1);

      const more = [...steps, makeStep({ stepId: 2 })];
      agentService.stepsSubject.next(more);
      expect(component.hoveredMessageIndex).toBe(2);
      expect(agentService.setHoveredMessage).toHaveBeenLastCalledWith(AGENT_ID, more[2]);
    });

    it("reverts to the latest step when unhovered (null)", () => {
      createComponent();
      const steps = [makeStep({ stepId: 0 }), makeStep({ stepId: 1 }), makeStep({ stepId: 2 })];
      agentService.stepsSubject.next(steps);
      component.setHoveredMessage(0);

      component.setHoveredMessage(null);
      expect(component.hoveredMessageIndex).toBe(2);
      expect(agentService.setHoveredMessage).toHaveBeenLastCalledWith(AGENT_ID, steps[2]);
    });
  });

  describe("HEAD-path filtering of visible steps", () => {
    it("shows only the root-to-HEAD ancestor chain when a HEAD is set", () => {
      createComponent();
      const a = makeStep({ messageId: "m1", stepId: 0, id: "a" });
      const b = makeStep({ messageId: "m1", stepId: 1, id: "b", parentId: "a" });
      const c = makeStep({ messageId: "m1", stepId: 2, id: "c", parentId: "b" });
      const d = makeStep({ messageId: "m2", stepId: 0, id: "d", parentId: "a" }); // branch off "a"
      agentService.stepsSubject.next([a, b, c, d]);

      // No HEAD yet: everything is visible.
      expect(component.visibleSteps.map(s => s.id)).toEqual(["a", "b", "c", "d"]);

      // HEAD at mid-chain "b": only the a -> b path remains.
      agentService.headIdSubject.next("b");
      expect(component.visibleSteps.map(s => s.id)).toEqual(["a", "b"]);

      // Clearing HEAD restores all steps.
      agentService.headIdSubject.next(null);
      expect(component.visibleSteps.map(s => s.id)).toEqual(["a", "b", "c", "d"]);
    });
  });

  describe("workflow reload while the tab is active", () => {
    const wfA = { wid: 42, name: "wf", content: { operators: [{ operatorID: "op-1" }] } } as unknown as Workflow;

    it("reloads on activation, deduplicates identical content, and stops when deactivated", () => {
      createComponent(makeAgentInfo(), false);

      // Inactive: workflow emissions are ignored.
      agentService.workflowSubject.next(wfA);
      expect(reloadWorkflow).not.toHaveBeenCalled();

      // Activating subscribes and replays the latest workflow.
      fixture.componentRef.setInput("isActive", true);
      fixture.detectChanges();
      expect(reloadWorkflow).toHaveBeenCalledTimes(1);
      expect(reloadWorkflow).toHaveBeenCalledWith(wfA, false, false);

      // A different object with JSON-identical content is suppressed.
      agentService.workflowSubject.next(JSON.parse(JSON.stringify(wfA)) as Workflow);
      expect(reloadWorkflow).toHaveBeenCalledTimes(1);

      // Content change goes through.
      const wfB = { ...wfA, content: { operators: [] } } as unknown as Workflow;
      agentService.workflowSubject.next(wfB);
      expect(reloadWorkflow).toHaveBeenCalledTimes(2);

      // Deactivating stops the subscription; later emissions do not reload.
      fixture.componentRef.setInput("isActive", false);
      fixture.detectChanges();
      agentService.workflowSubject.next({
        ...wfA,
        content: { operators: [{ operatorID: "op-2" }] },
      } as unknown as Workflow);
      expect(reloadWorkflow).toHaveBeenCalledTimes(2);
    });
  });

  describe("sendMessage / onEnterPress", () => {
    it("ignores whitespace-only input", () => {
      createComponent();
      component.currentMessage = "   ";
      component.sendMessage();
      expect(agentService.sendMessage).not.toHaveBeenCalled();
      expect(component.currentMessage).toBe("   ");
    });

    it("does not send while the agent is not AVAILABLE", () => {
      createComponent();
      agentService.stateSubject.next(AgentState.GENERATING);
      component.currentMessage = "hello";
      component.sendMessage();
      expect(agentService.sendMessage).not.toHaveBeenCalled();
      expect(component.currentMessage).toBe("hello");
    });

    it("sends the trimmed text and clears the input", () => {
      createComponent();
      component.currentMessage = "  hello world  ";
      component.sendMessage();
      expect(agentService.sendMessage).toHaveBeenCalledWith(AGENT_ID, "hello world");
      expect(component.currentMessage).toBe("");
    });

    it("Enter sends the message and prevents the default newline", () => {
      createComponent();
      component.currentMessage = "hi";
      const event = new KeyboardEvent("keydown", { key: "Enter" });
      const preventDefault = vi.spyOn(event, "preventDefault");
      component.onEnterPress(event);
      expect(preventDefault).toHaveBeenCalled();
      expect(agentService.sendMessage).toHaveBeenCalledWith(AGENT_ID, "hi");
    });

    it("Shift+Enter inserts a newline instead of sending", () => {
      createComponent();
      component.currentMessage = "hi";
      const event = new KeyboardEvent("keydown", { key: "Enter", shiftKey: true });
      const preventDefault = vi.spyOn(event, "preventDefault");
      component.onEnterPress(event);
      expect(preventDefault).not.toHaveBeenCalled();
      expect(agentService.sendMessage).not.toHaveBeenCalled();
    });
  });

  describe("state display helpers", () => {
    const cases: ReadonlyArray<[AgentState, string, string, string]> = [
      [AgentState.AVAILABLE, "check-circle", "#52c41a", "Agent is ready"],
      [AgentState.GENERATING, "sync", "#1890ff", "Agent is generating response..."],
      [AgentState.STOPPING, "sync", "#1890ff", "Agent is stopping..."],
      [AgentState.UNAVAILABLE, "close-circle", "#ff4d4f", "Agent is unavailable"],
    ];

    cases.forEach(([state, icon, color, tooltip]) => {
      it(`maps ${state} to icon "${icon}", color "${color}" and its tooltip`, () => {
        createComponent();
        agentService.stateSubject.next(state);
        expect(component.getStateIcon()).toBe(icon);
        expect(component.getStateIconColor()).toBe(color);
        expect(component.getStateTooltip()).toBe(tooltip);
      });
    });

    it("reports the per-state boolean flags", () => {
      createComponent();

      agentService.stateSubject.next(AgentState.AVAILABLE);
      expect(component.canSendMessage()).toBe(true);
      expect(component.isAvailable()).toBe(true);
      expect(component.isConnected()).toBe(true);
      expect(component.isGenerating()).toBe(false);
      expect(component.isStopping()).toBe(false);

      agentService.stateSubject.next(AgentState.GENERATING);
      expect(component.canSendMessage()).toBe(false);
      expect(component.isGenerating()).toBe(true);
      expect(component.isConnected()).toBe(true);

      agentService.stateSubject.next(AgentState.STOPPING);
      expect(component.isStopping()).toBe(true);
      expect(component.isConnected()).toBe(true);

      agentService.stateSubject.next(AgentState.UNAVAILABLE);
      expect(component.isConnected()).toBe(false);
      expect(component.canSendMessage()).toBe(false);
    });

    it("falls back to the unknown-status tooltip for an unrecognized state", () => {
      createComponent();
      (component as any).agentState = "Bogus";
      expect(component.getStateTooltip()).toBe("Agent status unknown");
      expect(component.getStateIcon()).toBe("close-circle");
      expect(component.getStateIconColor()).toBe("#ff4d4f");
    });
  });

  describe("showSystemInfo / refreshSystemInfo", () => {
    it("populates prompt and tools, applies default settings, and sorts operator types", () => {
      createComponent();
      const tool = { name: "createOperator", description: "Creates an operator", inputSchema: {}, enabled: true };
      agentService.getSystemInfo.mockReturnValue(of({ systemPrompt: "SYSTEM PROMPT TEXT", tools: [tool] }));
      agentService.getAgentSettings.mockReturnValue(of({}));
      agentService.getAvailableOperatorTypes.mockReturnValue(
        of([
          { type: "PythonUDF", description: "Runs Python code" },
          { type: "CSVScan", description: "Reads a CSV file" },
        ])
      );

      component.showSystemInfo();

      expect(component.isSystemInfoModalVisible).toBe(true);
      expect(component.systemPrompt).toBe("SYSTEM PROMPT TEXT");
      expect(component.availableTools).toEqual([tool]);
      // ?? defaults for a settings payload with no fields set:
      expect(component.settingsMaxCharLimit).toBe(20000);
      expect(component.settingsMaxCellCharLimit).toBe(4000);
      expect(component.settingsToolTimeoutSeconds).toBe(120);
      expect(component.settingsExecutionTimeoutMinutes).toBe(10);
      expect(component.settingsMaxSteps).toBe(10);
      expect(component.settingsAllowedOperatorTypes).toEqual([]);
      // Operator types come back sorted alphabetically:
      expect(component.allAvailableOperatorTypes.map(t => t.type)).toEqual(["CSVScan", "PythonUDF"]);
    });

    it("applies explicit settings values from the server", () => {
      createComponent();
      agentService.getAgentSettings.mockReturnValue(
        of({
          maxOperatorResultCharLimit: 111,
          maxOperatorResultCellCharLimit: 222,
          toolTimeoutSeconds: 33,
          executionTimeoutMinutes: 4,
          maxSteps: 5,
          allowedOperatorTypes: ["CSVScan"],
        })
      );

      component.showSystemInfo();

      expect(component.settingsMaxCharLimit).toBe(111);
      expect(component.settingsMaxCellCharLimit).toBe(222);
      expect(component.settingsToolTimeoutSeconds).toBe(33);
      expect(component.settingsExecutionTimeoutMinutes).toBe(4);
      expect(component.settingsMaxSteps).toBe(5);
      expect(component.settingsAllowedOperatorTypes).toEqual(["CSVScan"]);
    });

    it("closeSystemInfoModal hides the modal", () => {
      createComponent();
      component.showSystemInfo();
      component.closeSystemInfoModal();
      expect(component.isSystemInfoModalVisible).toBe(false);
    });
  });

  describe("settings save methods", () => {
    const saveCases = [
      {
        method: "saveMaxCharLimit",
        prop: "settingsMaxCharLimit",
        key: "maxOperatorResultCharLimit",
        value: 31000,
        toast: "Max character limit saved",
      },
      {
        method: "saveMaxCellCharLimit",
        prop: "settingsMaxCellCharLimit",
        key: "maxOperatorResultCellCharLimit",
        value: 512,
        toast: "Max cell character limit saved",
      },
      {
        method: "saveToolTimeout",
        prop: "settingsToolTimeoutSeconds",
        key: "toolTimeoutSeconds",
        value: 90,
        toast: "Tool timeout saved",
      },
      {
        method: "saveExecutionTimeout",
        prop: "settingsExecutionTimeoutMinutes",
        key: "executionTimeoutMinutes",
        value: 5,
        toast: "Execution timeout saved",
      },
      {
        method: "saveMaxSteps",
        prop: "settingsMaxSteps",
        key: "maxSteps",
        value: 25,
        toast: "Max steps saved",
      },
    ] as const;

    saveCases.forEach(({ method, prop, key, value, toast }) => {
      it(`${method} sends only { ${key} } and toasts "${toast}"`, () => {
        createComponent();
        (component as any)[prop] = value;
        (component as any)[method]();
        expect(agentService.updateAgentSettings).toHaveBeenCalledTimes(1);
        expect(agentService.updateAgentSettings).toHaveBeenCalledWith(AGENT_ID, { [key]: value });
        expect(notification.success).toHaveBeenCalledWith(toast);
      });
    });

    it("stays silent when the settings update errors (service already notified)", () => {
      createComponent();
      agentService.updateAgentSettings.mockReturnValue(throwError(() => new Error("nope")));
      component.saveMaxCharLimit();
      expect(notification.success).not.toHaveBeenCalled();
    });
  });

  describe("operator type selection", () => {
    const csv = { type: "CSVScan", description: "Reads a CSV file" };
    const python = { type: "PythonUDF", description: "Runs Python code" };

    it("toggling on adds without duplicates and saves; toggling off removes", () => {
      createComponent();
      component.allAvailableOperatorTypes = [csv, python];
      component.settingsAllowedOperatorTypes = ["CSVScan"];

      component.toggleOperatorType("PythonUDF", true);
      expect(component.settingsAllowedOperatorTypes).toEqual(["CSVScan", "PythonUDF"]);
      expect(agentService.updateAgentSettings).toHaveBeenLastCalledWith(AGENT_ID, {
        allowedOperatorTypes: ["CSVScan", "PythonUDF"],
      });
      expect(notification.success).toHaveBeenLastCalledWith("2 operators enabled");

      // Enabling an already-enabled type must not duplicate it.
      component.toggleOperatorType("PythonUDF", true);
      expect(component.settingsAllowedOperatorTypes).toEqual(["CSVScan", "PythonUDF"]);

      component.toggleOperatorType("CSVScan", false);
      expect(component.settingsAllowedOperatorTypes).toEqual(["PythonUDF"]);
      expect(component.isOperatorTypeEnabled("PythonUDF")).toBe(true);
      expect(component.isOperatorTypeEnabled("CSVScan")).toBe(false);
    });

    it("enableAllOperatorTypes selects every known type; deselectAllOperatorTypes clears", () => {
      createComponent();
      component.allAvailableOperatorTypes = [csv, python];

      component.enableAllOperatorTypes();
      expect(component.settingsAllowedOperatorTypes).toEqual(["CSVScan", "PythonUDF"]);
      expect(notification.success).toHaveBeenLastCalledWith("2 operators enabled");

      component.deselectAllOperatorTypes();
      expect(component.settingsAllowedOperatorTypes).toEqual([]);
      // An empty allow-list means "all operators enabled".
      expect(notification.success).toHaveBeenLastCalledWith("All operators enabled");
      expect(agentService.updateAgentSettings).toHaveBeenLastCalledWith(AGENT_ID, { allowedOperatorTypes: [] });
    });

    it("filters operator types by type or description, case-insensitively", () => {
      createComponent();
      component.allAvailableOperatorTypes = [csv, python];

      component.operatorTypeSearchQuery = "";
      expect(component.getFilteredOperatorTypes()).toEqual([csv, python]);

      component.operatorTypeSearchQuery = "PYTHON";
      expect(component.getFilteredOperatorTypes()).toEqual([python]);

      component.operatorTypeSearchQuery = "csv file";
      expect(component.getFilteredOperatorTypes()).toEqual([csv]);

      component.operatorTypeSearchQuery = "zzz";
      expect(component.getFilteredOperatorTypes()).toEqual([]);
    });
  });

  describe("exportReActSteps", () => {
    it("warns and skips the fetch when there is nothing to export", () => {
      createComponent();
      // Exercise the template binding too: the export button is the second toolbar button.
      const exportButton = fixture.nativeElement.querySelectorAll(".chat-toolbar button")[1] as HTMLButtonElement;
      exportButton.click();
      expect(notification.warning).toHaveBeenCalledWith("No ReAct steps to export");
      expect(agentService.getReActSteps).not.toHaveBeenCalled();
    });

    it("downloads fetched steps as JSON with operatorAccess flattened to a plain object", async () => {
      createComponent();
      const step = makeStep({
        operatorAccess: new Map([
          [0, { viewedOperatorIds: ["op-1"], addedOperatorIds: [], modifiedOperatorIds: ["op-2"] }],
        ]),
      });
      agentService.stepsSubject.next([step]);
      agentService.getReActSteps.mockReturnValue(of([step]));
      const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

      component.exportReActSteps();

      expect(agentService.getReActSteps).toHaveBeenCalledWith(AGENT_ID);
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      const blob = createObjectURL.mock.calls[0][0] as Blob;
      // jsdom's Blob has no .text(); read the contents with a FileReader instead.
      const text = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(blob);
      });
      const exported = JSON.parse(text);
      expect(exported.agentId).toBe(AGENT_ID);
      expect(exported.agentName).toBe("Test Agent");
      expect(exported.modelType).toBe("gpt-test");
      expect(exported.stepCount).toBe(1);
      expect(exported.steps[0].operatorAccess).toEqual({
        "0": { viewedOperatorIds: ["op-1"], addedOperatorIds: [], modifiedOperatorIds: ["op-2"] },
      });
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:mock-url");
      expect(notification.success).toHaveBeenCalledWith("Exported 1 ReAct steps");
    });

    it("shows an error toast when the fetch fails", () => {
      createComponent();
      agentService.stepsSubject.next([makeStep()]);
      agentService.getReActSteps.mockReturnValue(throwError(() => new Error("boom")));
      vi.spyOn(console, "error").mockImplementation(() => {});

      component.exportReActSteps();

      expect(notification.error).toHaveBeenCalledWith("Failed to export ReAct steps");
      expect(createObjectURL).not.toHaveBeenCalled();
    });
  });

  describe("template rendering", () => {
    it("renders user and agent message bubbles with roles, content and tool summary", async () => {
      createComponent();
      const userStep = makeStep({ messageId: "m1", stepId: 0, role: "user", content: "hello agent" });
      const agentStep = makeStep({
        messageId: "m1",
        stepId: 1,
        role: "agent",
        content: "hi human",
        isBegin: true,
        toolCalls: [{ toolName: "addOperator" }],
        usage: { totalTokens: 10 },
      });
      agentService.stepsSubject.next([userStep, agentStep]);
      fixture.detectChanges();
      // <markdown> writes its parsed HTML into the element only after awaiting an
      // async parse(), so flush a macrotask before asserting on the rendered text.
      // (fixture.whenStable() never settles here — the markdown pipeline keeps the
      // zone perpetually unstable.)
      await new Promise(resolve => setTimeout(resolve, 0));
      fixture.detectChanges();

      const messages = fixture.nativeElement.querySelectorAll(".messages-container .message");
      expect(messages.length).toBe(2);
      expect(messages[0].classList.contains("user-message")).toBe(true);
      expect(messages[0].textContent).toContain("You");
      expect(messages[0].textContent).toContain("hello agent");
      expect(messages[1].classList.contains("ai-message")).toBe(true);
      expect(messages[1].textContent).toContain("Test Agent");
      expect(messages[1].textContent).toContain("hi human");
      expect(messages[1].textContent).toContain("Execute 1 tool");
      // The latest step is auto-hovered, so its details button is visible.
      expect(messages[1].querySelector("button")).toBeTruthy();
    });

    it("pluralises the tool-call summary and opens the details modal from the hover button", () => {
      createComponent();
      // A pure tool-call step carries no text, so nothing here waits on <markdown>.
      const step = makeStep({
        content: "",
        isBegin: true,
        toolCalls: [{ toolName: "addOperator" }, { toolName: "runWorkflow" }],
      });
      agentService.stepsSubject.next([step]);
      fixture.detectChanges();

      const message = fixture.nativeElement.querySelector(".messages-container .message") as HTMLElement;
      expect(message.textContent).toContain("Execute 2 tools");

      // The newest step is auto-hovered, so its details button is the one rendered.
      (message.querySelector("button") as HTMLButtonElement).click();
      fixture.detectChanges();

      expect(component.selectedResponse).toBe(step);
      expect(component.isDetailsModalVisible).toBe(true);
    });

    it("closing the step-detail modal clears the flag through its two-way binding", () => {
      createComponent();
      component.showResponseDetails(makeStep());
      fixture.detectChanges();
      expect(component.isDetailsModalVisible).toBe(true);

      // The child owns the close control; its visibleChange output is what drives
      // the parent's [(visible)] binding back to false.
      const detailModal = fixture.debugElement.query(By.directive(ReActStepDetailModalComponent));
      expect(detailModal, "expected the step-detail modal to be in the template").toBeTruthy();

      detailModal.componentInstance.closeModal();
      fixture.detectChanges();

      expect(component.isDetailsModalVisible).toBe(false);
    });

    it("mirrors typed text into currentMessage through the textarea's ngModel binding", () => {
      createComponent();
      const textarea = fixture.nativeElement.querySelector("textarea") as HTMLTextAreaElement;
      const sendButton = fixture.nativeElement.querySelector(".input-area button") as HTMLButtonElement;
      expect(sendButton.disabled).toBe(true);

      textarea.value = "summarise the results";
      textarea.dispatchEvent(new Event("input"));
      fixture.detectChanges();

      expect(component.currentMessage).toBe("summarise the results");
      expect(sendButton.disabled).toBe(false);

      sendButton.click();
      expect(agentService.sendMessage).toHaveBeenCalledWith(AGENT_ID, "summarise the results");
      expect(component.currentMessage).toBe("");
    });

    it("shows the thinking spinner and stop button while generating", async () => {
      createComponent();
      agentService.stateSubject.next(AgentState.GENERATING);
      fixture.detectChanges();
      // The textarea's [disabled] binding rides on ngModel, whose disabled state is
      // pushed to the control value accessor on a microtask; flush it before asserting.
      await new Promise(resolve => setTimeout(resolve, 0));
      fixture.detectChanges();

      const loading = fixture.nativeElement.querySelector(".loading-message");
      expect(loading).toBeTruthy();
      expect(loading.textContent).toContain("Thinking...");
      expect(fixture.nativeElement.querySelector("textarea").disabled).toBe(true);

      const inputButtons = fixture.nativeElement.querySelectorAll(".input-area button");
      expect(inputButtons.length).toBe(2); // send + stop
      (inputButtons[1] as HTMLButtonElement).click();
      expect(agentService.stopGeneration).toHaveBeenCalledWith(AGENT_ID);
    });

    it("shows the stopping indicator while the agent stops", () => {
      createComponent();
      agentService.stateSubject.next(AgentState.STOPPING);
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector(".loading-message").textContent).toContain("Stopping...");
    });

    it("shows the disconnected banner and hides the clear button when unavailable", () => {
      createComponent();
      agentService.stateSubject.next(AgentState.UNAVAILABLE);
      fixture.detectChanges();

      const warning = fixture.nativeElement.querySelector(".connection-warning");
      expect(warning).toBeTruthy();
      expect(warning.textContent).toContain("Agent is disconnected. Please check your connection.");
      // Clear button (*ngIf isAvailable) is gone: only info + export remain.
      expect(fixture.nativeElement.querySelectorAll(".chat-toolbar button").length).toBe(2);

      agentService.stateSubject.next(AgentState.AVAILABLE);
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector(".connection-warning")).toBeNull();
      expect(fixture.nativeElement.querySelectorAll(".chat-toolbar button").length).toBe(3);
    });

    it("disables the send button until there is input and the agent is available", () => {
      createComponent();
      const sendButton = fixture.nativeElement.querySelector(".input-area button") as HTMLButtonElement;
      expect(sendButton.disabled).toBe(true); // empty input

      component.currentMessage = "run it";
      fixture.detectChanges();
      expect(sendButton.disabled).toBe(false);
      sendButton.click();
      expect(agentService.sendMessage).toHaveBeenCalledWith(AGENT_ID, "run it");

      component.currentMessage = "again";
      agentService.stateSubject.next(AgentState.GENERATING);
      fixture.detectChanges();
      expect(sendButton.disabled).toBe(true);
    });

    it("clear button delegates to the service", () => {
      createComponent();
      const clearButton = fixture.nativeElement.querySelectorAll(".chat-toolbar button")[2] as HTMLButtonElement;
      clearButton.click();
      expect(agentService.clearMessages).toHaveBeenCalledWith(AGENT_ID);
    });

    describe("system-info modal", () => {
      // The modal body renders inside the CDK overlay, which is attached to
      // ApplicationRef rather than to this fixture — tick() re-renders it.
      const flushOverlay = (): void => {
        fixture.detectChanges();
        TestBed.inject(ApplicationRef).tick();
      };

      // Lets the <markdown> component's awaited parse() result land in the DOM
      // without depending on full zone stability while the overlay is open.
      const flushAsyncRendering = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0));

      const clickTab = (label: string): void => {
        // Prefer the innermost [role="tab"] node: HTMLElement.click() bubbles,
        // so this reaches the tab's click listener wherever nz-tabs attached it.
        let candidates = Array.from(document.querySelectorAll<HTMLElement>("[role='tab']"));
        if (candidates.length === 0) {
          candidates = Array.from(document.querySelectorAll<HTMLElement>(".ant-tabs-tab"));
        }
        const tab = candidates.find(el => (el.textContent ?? "").includes(label));
        expect(tab, `expected a tab header containing "${label}"`).toBeTruthy();
        tab!.click();
        flushOverlay();
      };

      const buttonWithText = (label: string): HTMLButtonElement => {
        const button = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
          candidate => (candidate.textContent ?? "").trim() === label
        );
        expect(button, `expected a button labelled "${label}"`).toBeTruthy();
        return button!;
      };

      beforeEach(() => {
        createComponent();
        agentService.getSystemInfo.mockReturnValue(
          of({
            systemPrompt: "SYSTEM PROMPT TEXT",
            tools: [{ name: "createOperator", description: "Creates an operator", inputSchema: {}, enabled: true }],
          })
        );
        agentService.getAvailableOperatorTypes.mockReturnValue(
          of([
            { type: "PythonUDF", description: "Runs Python code" },
            { type: "CSVScan", description: "Reads a CSV file" },
          ])
        );
      });

      it("opens from the toolbar info button and renders all four tab headers", async () => {
        const infoButton = fixture.nativeElement.querySelector(".chat-toolbar button") as HTMLButtonElement;
        infoButton.click();
        fixture.detectChanges();
        await flushAsyncRendering();
        flushOverlay();

        const bodyText = document.body.textContent ?? "";
        expect(bodyText).toContain("Agent System Information");
        expect(bodyText).toContain("System Prompt");
        expect(bodyText).toContain("Tools (1)");
        expect(bodyText).toContain("Parameters");
        expect(bodyText).toContain("Operators");
        // The first tab is active by default and shows the fetched prompt.
        expect(bodyText).toContain("SYSTEM PROMPT TEXT");
      });

      it("renders the tools list, parameter inputs, and sorted operator toggles per tab", async () => {
        component.showSystemInfo();
        fixture.detectChanges();
        await flushAsyncRendering();
        flushOverlay();

        clickTab("Tools (1)");
        expect(document.body.textContent).toContain("createOperator");
        expect(document.body.textContent).toContain("Creates an operator");

        clickTab("Parameters");
        expect(document.querySelectorAll("nz-input-number").length).toBe(5);
        const paramsText = document.body.textContent ?? "";
        expect(paramsText).toContain("Max Operator Result Character Limit");
        expect(paramsText).toContain("Max Cell Character Limit");
        expect(paramsText).toContain("Tool Execution Timeout (seconds)");
        expect(paramsText).toContain("Workflow Execution Timeout (minutes)");
        expect(paramsText).toContain("Max Steps per Message");

        clickTab("Operators");
        expect(document.querySelectorAll("nz-switch").length).toBe(2);
        const operatorsText = document.body.textContent ?? "";
        // Sorted alphabetically: CSVScan renders before PythonUDF.
        expect(operatorsText.indexOf("CSVScan")).toBeGreaterThan(-1);
        expect(operatorsText.indexOf("CSVScan")).toBeLessThan(operatorsText.indexOf("PythonUDF"));

        // A query with no matches renders the empty-state hint instead of rows.
        component.operatorTypeSearchQuery = "nomatch-xyz";
        flushOverlay();
        expect(document.querySelectorAll("nz-switch").length).toBe(0);
        expect(document.body.textContent).toContain('No operators match "nomatch-xyz"');
      });

      it("edits and saves every parameter from the Parameters tab", async () => {
        component.showSystemInfo();
        fixture.detectChanges();
        await flushAsyncRendering();
        flushOverlay();
        clickTab("Parameters");

        const items = Array.from(document.querySelectorAll<HTMLElement>(".settings-param-item"));
        expect(items.length).toBe(5);

        // Each row is typed into and then saved, so both the [(ngModel)] write-back and
        // the row's own save handler run. Every value stays inside its nz-input-number
        // range, so nothing is clamped on the way in.
        const edits = [
          { typed: "35000", payload: { maxOperatorResultCharLimit: 35000 }, toast: "Max character limit saved" },
          { typed: "5000", payload: { maxOperatorResultCellCharLimit: 5000 }, toast: "Max cell character limit saved" },
          { typed: "300", payload: { toolTimeoutSeconds: 300 }, toast: "Tool timeout saved" },
          { typed: "25", payload: { executionTimeoutMinutes: 25 }, toast: "Execution timeout saved" },
          { typed: "7", payload: { maxSteps: 7 }, toast: "Max steps saved" },
        ];

        edits.forEach(({ typed, payload, toast }, index) => {
          const input = items[index].querySelector("input") as HTMLInputElement;
          input.value = typed;
          input.dispatchEvent(new Event("input"));
          flushOverlay();

          (items[index].querySelector(".settings-param-input > button") as HTMLButtonElement).click();

          expect(agentService.updateAgentSettings).toHaveBeenCalledWith(AGENT_ID, payload);
          expect(notification.success).toHaveBeenCalledWith(toast);
        });

        expect(component.settingsMaxCharLimit).toBe(35000);
        expect(component.settingsMaxCellCharLimit).toBe(5000);
        expect(component.settingsToolTimeoutSeconds).toBe(300);
        expect(component.settingsExecutionTimeoutMinutes).toBe(25);
        expect(component.settingsMaxSteps).toBe(7);
      });

      it("toggles, bulk-selects and searches operator types from the Operators tab", async () => {
        component.showSystemInfo();
        fixture.detectChanges();
        await flushAsyncRendering();
        flushOverlay();
        clickTab("Operators");

        // Nothing is allowed yet, so every switch starts off and the first click turns
        // its row on. Doing this before the bulk buttons keeps the assertion independent
        // of when ngModel pushes the new checked state back into nz-switch.
        const switches = Array.from(document.querySelectorAll<HTMLElement>("nz-switch"));
        expect(switches.length).toBe(2);
        switches[0].click(); // rows are sorted, so this is CSVScan
        flushOverlay();
        expect(component.settingsAllowedOperatorTypes).toEqual(["CSVScan"]);
        expect(agentService.updateAgentSettings).toHaveBeenCalledWith(AGENT_ID, { allowedOperatorTypes: ["CSVScan"] });
        expect(notification.success).toHaveBeenCalledWith("1 operators enabled");

        await flushAsyncRendering();
        flushOverlay();

        buttonWithText("Select All").click();
        flushOverlay();
        expect(component.settingsAllowedOperatorTypes).toEqual(["CSVScan", "PythonUDF"]);
        expect(notification.success).toHaveBeenCalledWith("2 operators enabled");

        buttonWithText("Deselect All").click();
        flushOverlay();
        expect(component.settingsAllowedOperatorTypes).toEqual([]);
        expect(agentService.updateAgentSettings).toHaveBeenCalledWith(AGENT_ID, { allowedOperatorTypes: [] });
        expect(notification.success).toHaveBeenCalledWith("All operators enabled");

        const search = document.querySelector("input[placeholder='Search operators...']") as HTMLInputElement;
        search.value = "python";
        search.dispatchEvent(new Event("input"));
        flushOverlay();

        expect(component.operatorTypeSearchQuery).toBe("python");
        expect(document.querySelectorAll("nz-switch").length).toBe(1);
        expect(document.body.textContent).toContain("PythonUDF");
      });

      // nz-modal emits nzVisibleChange when it closes on its own (NzModalService.closeAll,
      // for instance) rather than through the toolbar, and [(nzVisible)] has to carry
      // that back into the component.
      it("clears the modal flag when nz-modal reports that it closed", () => {
        component.showSystemInfo();
        flushOverlay();
        expect(component.isSystemInfoModalVisible).toBe(true);

        // The step-detail child renders an <nz-modal> of its own, so pick this one by title.
        const systemInfoModal = fixture.debugElement
          .queryAll(By.directive(NzModalComponent))
          .find(modal => modal.componentInstance.nzTitle === "Agent System Information");
        expect(systemInfoModal, "expected the system-info nz-modal to be in the template").toBeTruthy();

        systemInfoModal!.triggerEventHandler("nzVisibleChange", false);
        fixture.detectChanges();

        expect(component.isSystemInfoModalVisible).toBe(false);
      });
    });
  });

  describe("review mode", () => {
    const op = (id: string, type: string, props: Record<string, unknown> = {}) => ({
      operatorID: id,
      operatorType: type,
      operatorVersion: "1",
      operatorProperties: props,
      inputPorts: [],
      outputPorts: [],
      showAdvanced: false,
    });
    const wf = (...operators: ReturnType<typeof op>[]) =>
      ({ operators, links: [], operatorPositions: {}, commentBoxes: [], settings: {} }) as any;

    /** op1 renamed its file, op2 deleted, op3 added. */
    const review: PendingReview = {
      baseline: wf(op("op1", "CSVFileScan", { fileName: "a.csv" }), op("op2", "Filter")),
      proposed: wf(op("op1", "CSVFileScan", { fileName: "b.csv" }), op("op3", "Aggregate")),
      messageIds: ["m1"],
    };

    const card = (): HTMLElement | null => fixture.nativeElement.querySelector(".review-card");
    const cardButton = (label: string): HTMLButtonElement =>
      Array.from(card()!.querySelectorAll("button")).find(b => b.textContent!.includes(label)) as HTMLButtonElement;

    function openReview(r: PendingReview = review): void {
      agentService.pendingReviewSubject.next(r);
      fixture.detectChanges();
    }

    it("shows no review card while nothing awaits a decision", () => {
      createComponent();
      expect(card()).toBeNull();
      expect(component.pendingReview).toBeNull();
    });

    it("shows the card with a count per kind of change once a review arrives", () => {
      createComponent();

      openReview();

      expect(card()).toBeTruthy();
      expect(card()!.textContent).toContain("Review agent changes");
      expect(card()!.textContent).toContain("1 added");
      expect(card()!.textContent).toContain("1 modified");
      expect(card()!.textContent).toContain("1 removed");
    });

    it("labels the review's added and modified operators on the canvas", () => {
      createComponent();

      openReview();

      expect(agentService.showReviewHighlight).toHaveBeenLastCalledWith(AGENT_ID, ["op3"], ["op1"]);
    });

    it("rests the canvas labels on the review, not the latest step, when the pointer leaves a message", () => {
      createComponent();
      agentService.stepsSubject.next([makeStep({ stepId: 0 }), makeStep({ stepId: 1 })]);
      openReview();
      component.setHoveredMessage(0);
      agentService.showReviewHighlight.mockClear();

      component.setHoveredMessage(null);

      expect(agentService.showReviewHighlight).toHaveBeenCalledWith(AGENT_ID, ["op3"], ["op1"]);
      expect(component.hoveredMessageIndex).toBeNull();
    });

    it("hands the canvas labels back to the latest step once the review is resolved", () => {
      createComponent();
      const steps = [makeStep({ stepId: 0 }), makeStep({ stepId: 1 })];
      agentService.stepsSubject.next(steps);
      openReview();

      agentService.pendingReviewSubject.next(null);
      fixture.detectChanges();

      expect(agentService.setHoveredMessage).toHaveBeenLastCalledWith(AGENT_ID, steps[1]);
      expect(card()).toBeNull();
    });

    it("Accept all keeps the edits through the service", () => {
      createComponent();
      openReview();

      cardButton("Accept all").click();

      expect(agentService.acceptReview).toHaveBeenCalledWith(AGENT_ID);
      expect(agentService.rejectReview).not.toHaveBeenCalled();
    });

    it("Reject all asks for confirmation before discarding", () => {
      createComponent();
      openReview();

      cardButton("Reject all").click();
      fixture.detectChanges();

      expect(agentService.rejectReview).not.toHaveBeenCalled();
      expect(card()!.textContent).toContain("Discard these changes");

      cardButton("Discard").click();
      fixture.detectChanges();

      expect(agentService.rejectReview).toHaveBeenCalledWith(AGENT_ID);
      expect(card()!.textContent).not.toContain("Discard these changes");
    });

    it("cancelling the confirmation keeps the review and sends nothing", () => {
      createComponent();
      openReview();
      cardButton("Reject all").click();
      fixture.detectChanges();

      cardButton("Cancel").click();
      fixture.detectChanges();

      expect(agentService.rejectReview).not.toHaveBeenCalled();
      expect(cardButton("Reject all")).toBeTruthy();
    });

    it("a new review clears a confirmation left open on the previous one", () => {
      createComponent();
      openReview();
      component.rejectReview();
      expect(component.confirmingReject).toBe(true);

      openReview({ ...review, messageIds: ["m1", "m2"] });

      expect(component.confirmingReject).toBe(false);
    });

    it("Request changes moves focus to the chat input and changes its prompt", () => {
      createComponent();
      openReview();
      const textarea = fixture.nativeElement.querySelector("textarea") as HTMLTextAreaElement;

      cardButton("Request changes").click();
      fixture.detectChanges();

      expect(document.activeElement).toBe(textarea);
      expect(textarea.placeholder).toContain("Describe what to change");
      expect(agentService.acceptReview).not.toHaveBeenCalled();
      expect(agentService.rejectReview).not.toHaveBeenCalled();
    });

    it("disables the decision buttons and says so while the agent revises", () => {
      createComponent();
      openReview();

      agentService.stateSubject.next(AgentState.GENERATING);
      fixture.detectChanges();

      expect(cardButton("Accept all").disabled).toBe(true);
      expect(cardButton("Reject all").disabled).toBe(true);
      expect(cardButton("Request changes").disabled).toBe(true);
      expect(card()!.textContent).toContain("Revising");
      expect(component.canDecideReview()).toBe(false);
    });

    it("falls back to a plain notice when the review content cannot be diffed", () => {
      createComponent();

      openReview({ baseline: null as any, proposed: wf(), messageIds: ["m1"] });

      expect(component.reviewDiff).toBeNull();
      expect(card()!.textContent).toContain("could not be summarized");
      expect(agentService.showReviewHighlight).toHaveBeenLastCalledWith(AGENT_ID, [], []);
      expect(cardButton("Accept all")).toBeTruthy();
    });

    describe("review on the canvas", () => {
      it("puts the active tab's review on the canvas and takes it off once resolved", () => {
        createComponent(makeAgentInfo(), true);

        openReview();
        expect(reviewCanvas.show).toHaveBeenLastCalledWith(review, component.reviewDiff, AGENT_ID);

        agentService.pendingReviewSubject.next(null);
        expect(reviewCanvas.hide).toHaveBeenCalledTimes(1);
        expect(reviewCanvas.hide).toHaveBeenLastCalledWith(AGENT_ID);
      });

      it("keeps the review of the open workflow's agent on the canvas from a background tab", () => {
        // Reloading the page or opening "+ Agent" leaves the agent's tab in the background; its edits
        // are still on the canvas, so the review must stay there too.
        createComponent(makeAgentInfo({ delegate: { workflowId: OPEN_WID } } as Partial<AgentInfo>), false);
        openReview();
        expect(reviewCanvas.show).toHaveBeenCalledTimes(1);

        fixture.componentRef.setInput("isActive", true);
        fixture.detectChanges();
        fixture.componentRef.setInput("isActive", false);
        fixture.detectChanges();

        expect(reviewCanvas.hide).not.toHaveBeenCalled();
        expect(shownOwner).toBe(AGENT_ID);
      });

      it("leaves the canvas alone for an agent on another workflow", () => {
        createComponent(makeAgentInfo({ delegate: { workflowId: OPEN_WID + 1 } } as Partial<AgentInfo>), true);
        openReview();

        expect(reviewCanvas.show).not.toHaveBeenCalled();
      });

      it("leaves the canvas alone from a background tab for an agent bound to no workflow", () => {
        createComponent(makeAgentInfo(), false);
        openReview();
        expect(reviewCanvas.show).not.toHaveBeenCalled();

        fixture.componentRef.setInput("isActive", true);
        fixture.detectChanges();
        expect(reviewCanvas.show).toHaveBeenCalledTimes(1);

        fixture.componentRef.setInput("isActive", false);
        fixture.detectChanges();
        expect(reviewCanvas.hide).toHaveBeenCalledTimes(1);
      });

      it("does not take over the canvas from another agent's review while in the background", () => {
        shownOwner = "agent-2";
        createComponent(makeAgentInfo({ delegate: { workflowId: OPEN_WID } } as Partial<AgentInfo>), false);
        openReview();

        expect(reviewCanvas.show).not.toHaveBeenCalled();
        expect(shownOwner).toBe("agent-2");
      });

      it("never hides a review it did not show", () => {
        createComponent(makeAgentInfo(), true);

        agentService.pendingReviewSubject.next(null);
        fixture.destroy();

        expect(reviewCanvas.hide).not.toHaveBeenCalled();
      });

      it("takes its review off the canvas when destroyed", () => {
        createComponent(makeAgentInfo(), true);
        openReview();

        fixture.destroy();

        expect(reviewCanvas.hide).toHaveBeenCalledTimes(1);
      });

      it("re-applies the decorations after the agent's workflow is reloaded", () => {
        createComponent(makeAgentInfo(), true);
        openReview();

        agentService.workflowSubject.next({ content: review.proposed } as Workflow);

        expect(reloadWorkflow).toHaveBeenCalled();
        expect(reviewCanvas.showChanges).toHaveBeenCalled();
        expect(reviewCanvas.redecorate).toHaveBeenCalledTimes(1);
        // The original view is left before the reload, so the newer version is what stays on screen.
        expect(reviewCanvas.showChanges.mock.invocationCallOrder[0]).toBeLessThan(
          reloadWorkflow.mock.invocationCallOrder[0]
        );
      });

      it("does not touch the canvas review on reloads when none is shown", () => {
        createComponent(makeAgentInfo(), true);

        agentService.workflowSubject.next({ content: review.proposed } as Workflow);

        expect(reviewCanvas.showChanges).not.toHaveBeenCalled();
        expect(reviewCanvas.redecorate).not.toHaveBeenCalled();
      });

      it("returns to the agent's version before a change request is sent", () => {
        createComponent(makeAgentInfo(), true);
        openReview();
        component.currentMessage = "use a pie chart";

        component.sendMessage();

        expect(reviewCanvas.showChanges).toHaveBeenCalled();
        expect(reviewCanvas.showChanges.mock.invocationCallOrder[0]).toBeLessThan(
          agentService.sendMessage.mock.invocationCallOrder[0]
        );
      });

      it("offers Show original on the active tab and switches its label while the original is shown", () => {
        createComponent(makeAgentInfo(), true);
        openReview();

        cardButton("Show original").click();
        expect(reviewCanvas.toggleOriginal).toHaveBeenCalledTimes(1);

        reviewCanvas.state$.next({ review, diff: component.reviewDiff, viewingOriginal: true, agentEditing: false });
        fixture.detectChanges();

        expect(component.viewingOriginal).toBe(true);
        expect(cardButton("Back to changes")).toBeTruthy();
      });

      it("ignores the original view of a review that is not this chat's", () => {
        createComponent(makeAgentInfo(), true);
        openReview();

        reviewCanvas.state$.next({ review: { ...review }, diff: null, viewingOriginal: true, agentEditing: false });

        expect(component.viewingOriginal).toBe(false);
      });

      it("does not offer Show original from a background tab", () => {
        createComponent(makeAgentInfo(), false);
        openReview();

        expect(cardButton("Show original")).toBeUndefined();
      });
    });

    describe("canvas lock", () => {
      const boundAgent = (): AgentInfo =>
        makeAgentInfo({
          delegate: { workflowId: OPEN_WID },
          settings: { editApprovalMode: "review" },
        } as Partial<AgentInfo>);

      it("locks the canvas while a review is pending on the active tab, and unlocks on resolve", () => {
        createComponent(makeAgentInfo(), true);

        openReview();
        expect(lockReason()).toBe("review");

        agentService.pendingReviewSubject.next(null);
        expect(lockReason()).toBeNull();
      });

      it("keeps the lock while the open workflow's agent tab is in the background", () => {
        createComponent(boundAgent(), false);
        openReview();
        expect(lockReason()).toBe("review");

        fixture.componentRef.setInput("isActive", true);
        fixture.detectChanges();
        fixture.componentRef.setInput("isActive", false);
        fixture.detectChanges();

        expect(lockReason()).toBe("review");
      });

      it("never locks for an agent on another workflow", () => {
        createComponent(makeAgentInfo({ delegate: { workflowId: OPEN_WID + 1 } } as Partial<AgentInfo>), true);
        openReview();

        expect(lockReason()).toBeNull();
      });

      it("does not lock from a background tab for an agent bound to no workflow", () => {
        createComponent(makeAgentInfo(), false);
        openReview();
        expect(lockReason()).toBeNull();

        fixture.componentRef.setInput("isActive", true);
        fixture.detectChanges();
        expect(lockReason()).toBe("review");
      });

      it("locks from the start of a review-mode run, so the agent's next step cannot drop a user edit", () => {
        createComponent(boundAgent(), false);

        agentService.stateSubject.next(AgentState.GENERATING);
        expect(lockReason()).toBe("run");

        agentService.stateSubject.next(AgentState.STOPPING);
        expect(lockReason()).toBe("run");
      });

      it("releases a run's lock when the run ends with nothing to review", () => {
        createComponent(boundAgent(), true);
        agentService.stateSubject.next(AgentState.GENERATING);

        agentService.stateSubject.next(AgentState.AVAILABLE);

        expect(lockReason()).toBeNull();
      });

      it("hands a run's lock straight to the review it produced", () => {
        createComponent(boundAgent(), true);
        agentService.stateSubject.next(AgentState.GENERATING);
        reviewCanvas.setLock.mockClear();

        // The review event arrives before the run-end status.
        openReview();
        expect(lockReason()).toBe("review");
        agentService.stateSubject.next(AgentState.AVAILABLE);

        expect(lockReason()).toBe("review");
        expect(reviewCanvas.setLock).not.toHaveBeenCalledWith(AGENT_ID, null);
      });

      it("does not lock during a run in auto mode", () => {
        createComponent(makeAgentInfo({ delegate: { workflowId: OPEN_WID } } as Partial<AgentInfo>), true);

        agentService.stateSubject.next(AgentState.GENERATING);

        expect(lockReason()).toBeNull();
      });

      it("releases the lock when the chat is destroyed mid-review or mid-run", () => {
        createComponent(boundAgent(), true);
        agentService.stateSubject.next(AgentState.GENERATING);
        openReview();

        fixture.destroy();

        expect(lockReason()).toBeNull();
      });
    });

    describe("settings", () => {
      it("reads the mode from the server settings, defaulting to auto", () => {
        createComponent();
        agentService.getAgentSettings.mockReturnValue(of({}));
        component.showSystemInfo();
        expect(component.settingsEditApprovalMode).toBe("auto");

        agentService.getAgentSettings.mockReturnValue(of({ editApprovalMode: "review" }));
        component.showSystemInfo();
        expect(component.settingsEditApprovalMode).toBe("review");
      });

      it("starts from the mode the agent was created with", () => {
        createComponent(makeAgentInfo({ settings: { editApprovalMode: "review" } }));
        expect(component.settingsEditApprovalMode).toBe("review");
      });

      it.each([
        [true, "review", "Agent edits will wait for your review"],
        [false, "auto", "Agent edits will apply immediately"],
      ] as const)("turning review %s saves { editApprovalMode: %s }", (on, mode, toast) => {
        createComponent();

        component.saveEditApprovalMode(on);

        expect(agentService.updateAgentSettings).toHaveBeenCalledWith(AGENT_ID, { editApprovalMode: mode });
        expect(component.settingsEditApprovalMode).toBe(mode);
        expect(notification.success).toHaveBeenCalledWith(toast);
      });

      it("keeps the previous mode when saving fails (the service already notified)", () => {
        createComponent();
        agentService.updateAgentSettings.mockReturnValue(throwError(() => new Error("nope")));

        component.saveEditApprovalMode(true);

        expect(component.settingsEditApprovalMode).toBe("auto");
        expect(notification.success).not.toHaveBeenCalled();
      });

      it("toggles review mode from the toolbar checkbox", () => {
        createComponent();
        const toggle = fixture.debugElement.query(By.css(".chat-toolbar .review-mode-toggle"));
        expect(toggle.nativeElement.textContent).toContain("Review edits");

        toggle.triggerEventHandler("ngModelChange", true);

        expect(agentService.updateAgentSettings).toHaveBeenCalledWith(AGENT_ID, { editApprovalMode: "review" });
        expect(component.settingsEditApprovalMode).toBe("review");
      });
    });
  });
});

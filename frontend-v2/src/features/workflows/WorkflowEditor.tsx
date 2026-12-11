import {
  addOperator,
  newOperatorFromSchema,
  terminalOperatorIds,
  workflowToYDoc,
  type AgentRun,
  type OperatorMetadata,
  type Point,
} from "@texera-v2/protocol";
import * as Y from "yjs";
import {
  Boxes,
  Crosshair,
  Eye,
  EyeOff,
  History,
  MessageSquarePlus,
  MousePointer2,
  Sparkles,
  WifiOff,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Avatar } from "@/components/ui/avatar";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/components/ui/cn";
import { operatorCategories } from "@/features/canvas/operator-category";
import { WorkflowCanvas } from "@/features/canvas/WorkflowCanvas";
import { useWorkflowGraph } from "@/features/canvas/use-workflow-graph";
import { OperatorCatalog } from "@/features/operator-catalog/OperatorCatalog";
import { PropertyPanel } from "@/features/properties/PropertyPanel";
import { useCollabDoc, type Peer } from "@/features/collab/useCollabDoc";
import { useOperatorMetadata } from "@/lib/query";
import { useSession } from "@/lib/session";
import { nextDropPosition, remoteCursorsOf, remoteSelectionsOf } from "./presence";
import { colorFor } from "@/components/ui/avatar-utils";
import {
  groupChats,
  privateChatsOf,
  useUpdateChat,
  useChatEvents,
  useChats,
  useComments,
  useMembers,
  useOpenPrivateChat,
} from "@/features/chat-data";
import type { CommentPin } from "@/features/canvas/flow-mapping";
import { ChatPanel, type DraftComment } from "./ChatPanel";
import { ProposalSlot } from "./ProposalSlot";
import { RunSlot } from "./RunSlot";
import { toCanvasSuggestions, useFollowAgent, useHideSuggestions } from "./suggestions";
import { ResultsDock } from "./ResultsDock";
import { RunToolbar } from "@/features/run-ui";
import { VersionsPanel } from "@/features/versions";
import { useExecution } from "@/features/execution/use-execution";
import { useSelectedComputingUnit } from "@/features/execution/use-computing-unit";
import { useSelectedWarehouse } from "@/features/execution/use-warehouse";
import { AgentSettingsDialog } from "@/features/agent-settings";
import {
  locksByOperator,
  useBreakLock,
  useResolveAnnotation,
  useUpdateAgentSettings,
  useWorkflowAgentState,
  lastFinishedRun,
  runStatsByOperator,
  useCloneVersion,
  useRestoreVersion,
  useVersionContent,
  useVersions,
  useWorkflowRuns,
} from "@/features/workflow-state";

export function WorkflowEditor({ wid }: { wid: number }) {
  const token = useSession(s => s.token);
  const user = useSession(s => s.user);
  const session = useCollabDoc(wid, token, user ? { uid: user.uid, name: user.name || user.email } : null);
  const metadata = useOperatorMetadata();
  const [selection, setSelection] = useState<string[]>([]);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [tool, setTool] = useState<"select" | "comment">("select");
  const [highlighted, setHighlighted] = useState<string[]>([]);
  const [threadRootId, setThreadRootId] = useState<string | null>(null);
  const [draftComment, setDraftComment] = useState<DraftComment | null>(null);
  const [chosenChatId, setChosenChatId] = useState<string | null>(null);
  // One origin object per editor instance: local undo only tracks edits made here.
  const origin = useMemo(() => ({ source: "frontend-v2", wid }), [wid]);

  const typeLabels = useMemo(
    () =>
      Object.fromEntries(
        (metadata.data?.operators ?? []).map(o => [o.operatorType, o.additionalMetadata.userFriendlyName]),
      ),
    [metadata.data],
  );
  const typeCategories = useMemo(() => operatorCategories(metadata.data), [metadata.data]);

  const readOnly = session.readOnly || session.status !== "synced";
  // Stable references per awareness change, so the canvas does not rebuild nodes on every render.
  const remoteSelections = useMemo(() => remoteSelectionsOf(session.peers), [session.peers]);
  const remoteCursors = useMemo(() => remoteCursorsOf(session.peers), [session.peers]);

  const add = (md: OperatorMetadata, operatorType: string, position?: Point) => {
    const schema = md.operators.find(o => o.operatorType === operatorType);
    if (!schema || readOnly) return;
    const op = newOperatorFromSchema(schema, crypto.randomUUID());
    const count = session.doc.getMap("operatorIDMap").size;
    addOperator(session.doc, op, position ?? nextDropPosition(count), origin);
    setSelection([op.operatorID]);
    session.setSelection([op.operatorID]);
  };

  const graph = useWorkflowGraph(session.doc);
  const liveSelection = selection.filter(id => graph.operators.some(o => o.operatorID === id));
  const selectedOp =
    liveSelection.length === 1 ? graph.operators.find(o => o.operatorID === liveSelection[0]) : undefined;
  const selectedSchema = selectedOp && metadata.data?.operators.find(o => o.operatorType === selectedOp.operatorType);

  // ---- chat ----
  const chats = useChats(wid);
  const teamChats = useMemo(() => groupChats(chats.data ?? []), [chats.data]);
  const privateChats = useMemo(
    () => (user && chats.data ? privateChatsOf(chats.data, user.uid) : []),
    [chats.data, user],
  );
  // Team chat for comments and "Share to #…": the first one that is not archived.
  const generalChat = teamChats.find(c => !c.archived) ?? teamChats[0] ?? null;
  const activeChatId =
    (chosenChatId && chats.data?.some(c => c.id === chosenChatId) ? chosenChatId : null) ?? generalChat?.id ?? null;
  const activeIsPrivate = privateChats.some(c => c.id === activeChatId);
  const openPrivate = useOpenPrivateChat(wid);
  const updateChat = useUpdateChat();
  const showChat = (id: string) => {
    setChosenChatId(id);
    setThreadRootId(null);
    setDraftComment(null);
  };
  const chatIds = useMemo(() => (chats.data ?? []).map(c => c.id), [chats.data]);
  const events = useChatEvents({ wid, chatIds, activeChatId });
  const members = useMembers(wid);
  // Comments (C tool, pins) always live in the team chat, also while the private chat is open.
  const commentChatId = activeIsPrivate ? (generalChat?.id ?? null) : activeChatId;
  const comments = useComments(commentChatId);

  // ---- agent proposals, locks, annotations (M5) ----
  const agentState = useWorkflowAgentState(wid);
  const breakLock = useBreakLock(wid);
  const resolveAnnotation = useResolveAnnotation();
  const updateSettings = useUpdateAgentSettings(wid);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // ---- suggestions on the canvas (P1): every pending proposal and live draft, always drawn ----
  const meName = user ? user.name || user.email : null;
  const suggestions = useMemo(
    () => toCanvasSuggestions(agentState.data, meName, user?.uid),
    [agentState.data, meName, user?.uid],
  );
  const [hideSuggestions, setHideSuggestions] = useHideSuggestions(user?.uid ?? 0, wid);
  const [followAgent, setFollowAgent] = useFollowAgent(user?.uid ?? 0, wid);
  const [focusId, setFocusId] = useState<string | null>(null);
  // Focus ends by itself when its proposal is decided (or its draft ends).
  const focusSuggestionId = focusId && suggestions.some(s => s.id === focusId) ? focusId : null;
  const [focusMessageId, setFocusMessageId] = useState<string | null>(null);
  /** Click on a ghost / diff: open the chat that holds the suggestion and scroll to its card. */
  const openSuggestion = (id: string) => {
    const p = agentState.data?.proposals.find(x => x.id === id);
    const d = agentState.data?.drafts?.find(x => x.turnId === id);
    const chatId = p?.chatId ?? d?.chatId;
    // Someone else's private chat is not listed: the ghost's label says where it comes from.
    if (!chatId || !chats.data?.some(c => c.id === chatId)) return;
    setChosenChatId(chatId);
    setDraftComment(null);
    setThreadRootId(null);
    setFocusMessageId(p?.messageId ?? null);
  };
  const locks = useMemo(() => (agentState.data ? locksByOperator(agentState.data) : undefined), [agentState.data]);
  const canWrite = agentState.data?.canWrite ?? false;

  // ---- runs (M2): human runs over /wsapi, agent runs from the runs cache ----
  const unit = useSelectedComputingUnit(wid, user?.uid ?? 0);
  const warehouse = useSelectedWarehouse(user?.uid ?? 0);
  const execution = useExecution({
    wid,
    uid: user?.uid ?? 0,
    cuid: unit.cuid,
    token,
    doc: session.doc,
    warehouseId: warehouse.whid,
    // Unknown until the status loads (or if it fails): assume required, so a run never goes out without one.
    warehouseEnabled: warehouse.enabled ?? true,
  });
  const runs = useWorkflowRuns(wid);
  const [resultsOpen, setResultsOpen] = useState(false);
  // A run that fails shows why: open the results drawer when new errors arrive.
  const errorCount = execution.errors.length;
  const [seenErrors, setSeenErrors] = useState(0);
  if (errorCount !== seenErrors) {
    setSeenErrors(errorCount);
    if (errorCount > 0 && execution.startedAt !== null) setResultsOpen(true);
  }
  const [resultOperatorId, setResultOperatorId] = useState<string | null>(null);
  const [agentRunView, setAgentRunView] = useState<{ run: AgentRun; operatorId: string } | null>(null);
  const humanRan = execution.startedAt !== null || Object.keys(execution.operatorStats).length > 0;
  const lastAgentRun = useMemo(() => lastFinishedRun(runs.data ?? []), [runs.data]);
  const runStats = useMemo(() => {
    if (humanRan) {
      const out: Record<
        string,
        { state: string; rowsIn: number; rowsOut: number; error?: string | null; source: "you" }
      > = {};
      for (const [id, st] of Object.entries(execution.operatorStats)) {
        const err = execution.errors.find(e => e.operatorId === id);
        out[id] = {
          state: st.operatorState,
          rowsIn: st.aggregatedInputRowCount,
          rowsOut: st.aggregatedOutputRowCount,
          error: err ? err.message : null,
          source: "you",
        };
      }
      return out;
    }
    if (!lastAgentRun) return null;
    return Object.fromEntries(
      Object.entries(runStatsByOperator(lastAgentRun)).map(([id, st]) => [id, { ...st, source: "agent" as const }]),
    );
  }, [humanRan, execution.operatorStats, execution.errors, lastAgentRun]);

  // ---- versions ----
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [previewVid, setPreviewVid] = useState<number | null>(null);
  const versions = useVersions(versionsOpen ? wid : 0);
  const versionContent = useVersionContent(wid, previewVid);
  const restore = useRestoreVersion(wid);
  const cloneVersion = useCloneVersion();
  const previewDoc = useMemo(
    () => (versionContent.data ? workflowToYDoc(versionContent.data, new Y.Doc()) : null),
    [versionContent.data],
  );

  const operatorLabel = (id: string) => {
    const op = graph.operators.find(o => o.operatorID === id);
    if (op) return op.customDisplayName || typeLabels[op.operatorType] || op.operatorType;
    // Operators a pending proposal would add are not on the canvas yet, but chat refs to them are not "deleted".
    for (const p of agentState.data?.proposals ?? []) {
      if (p.status !== "pending") continue;
      for (const c of p.commands) {
        if (c.op === "addOperator" && c.operator.operatorID === id) {
          return c.operator.customDisplayName || typeLabels[c.operator.operatorType] || c.operator.operatorType;
        }
      }
    }
    return undefined;
  };
  const composerOperators = graph.operators.map(o => ({ id: o.operatorID, label: operatorLabel(o.operatorID)! }));
  const selectionChips = liveSelection.map(id => ({ id, label: operatorLabel(id) ?? id }));

  // Comment pins: per operator, thread count and the latest thread's author.
  const pins = useMemo(() => {
    const out: Record<string, CommentPin & { latestRootId: string }> = {};
    for (const m of comments.data ?? []) {
      if (!m.anchor || m.deletedAt) continue;
      const name = m.author.kind === "user" || m.author.kind === "agent" ? m.author.name : "System";
      const prev = out[m.anchor.operatorId];
      out[m.anchor.operatorId] = {
        count: (prev?.count ?? 0) + 1 + m.replyCount,
        name,
        color: colorFor(name),
        latestRootId: m.id,
      };
    }
    return out;
  }, [comments.data]);

  const onlineUids = useMemo(
    () => [...new Set([...(user ? [user.uid] : []), ...session.peers.map(p => p.user.uid)])],
    [session.peers, user],
  );

  // Figma shortcuts: C = comment tool, V / Esc = select (not while typing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (
        t?.closest(
          'input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="dialog"],[role="listbox"]',
        ) ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey
      )
        return;
      if (e.key === "c" || e.key === "C") setTool("comment");
      if (e.key === "v" || e.key === "V" || e.key === "Escape") setTool("select");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const selectOperators = (ids: string[]) => {
    setSelection(ids);
    session.setSelection(ids);
  };

  if (session.status === "denied") {
    return (
      <Centered>
        <p className="text-[15px] font-semibold">You can't open this workflow</p>
        <p className="text-[12.5px] text-ink-3">It doesn't exist, or it isn't shared with you.</p>
      </Centered>
    );
  }

  return (
    <div className="flex h-full min-h-0">
      <aside className="flex w-[380px] shrink-0 flex-col border-r border-line bg-sidebar">
        {activeChatId && chats.data && user ? (
          <ChatPanel
            wid={wid}
            cuid={unit.cuid}
            renderRun={id => (
              <RunSlot
                wid={wid}
                runId={id}
                canWrite={canWrite}
                operatorName={operatorLabel}
                onOpenResults={(run, operatorId) => {
                  setAgentRunView({ run, operatorId });
                  setResultOperatorId(operatorId);
                  setResultsOpen(true);
                }}
              />
            )}
            renderProposal={id => (
              <ProposalSlot
                proposalId={id}
                state={agentState.data}
                operatorName={operatorLabel}
                typeName={type => typeLabels[type]}
                previewId={focusSuggestionId}
                onPreview={id => {
                  setFocusId(id);
                  if (id) setHideSuggestions(false);
                }}
                onHoverOperators={setHighlighted}
                meUid={user.uid}
                meIsOwner={(members.data ?? []).some(m => m.uid === user.uid && m.access === "OWNER")}
              />
            )}
            chats={chats.data}
            activeChatId={activeChatId}
            onSelectChat={id => {
              setFocusMessageId(null);
              setChosenChatId(id);
              setThreadRootId(null);
              setDraftComment(null);
            }}
            meUid={user.uid}
            members={members.data ?? []}
            onlineUids={onlineUids}
            operators={composerOperators}
            operatorName={operatorLabel}
            selection={selectionChips}
            onClearSelection={() => selectOperators([])}
            onHoverOperators={setHighlighted}
            onSelectOperator={id => selectOperators([id])}
            threadRootId={threadRootId}
            onOpenThread={id => {
              setDraftComment(null);
              setThreadRootId(id);
              // Back from a thread ends a pending focus, so the channel doesn't re-open the thread.
              if (id === null) setFocusMessageId(null);
            }}
            draftComment={draftComment}
            onDraftCommentDone={rootId => {
              setDraftComment(null);
              setThreadRootId(rootId);
            }}
            typing={events.typing}
            sendTyping={events.sendTyping}
            privateChats={privateChats}
            onNewPrivate={() => openPrivate.mutate({ new: true }, { onSuccess: c => showChat(c.id) })}
            onRenameChat={(chatId, title) => updateChat.mutate({ chatId, patch: { title } })}
            onArchiveChat={(chatId, archived) =>
              updateChat.mutate(
                { chatId, patch: { archived } },
                // Archiving the open chat moves you back to the team chat.
                {
                  onSuccess: () => {
                    if (!archived || chatId !== activeChatId) return;
                    // Move to the team chat, else to another open private chat; with neither, stay (read-only view).
                    const next = generalChat ?? privateChats.find(c => c.id !== chatId && !c.archived);
                    if (next) showChat(next.id);
                  },
                },
              )
            }
            shareTarget={generalChat && !generalChat.archived ? generalChat : null}
            focusMessageId={focusMessageId}
            onFocusDone={() => setFocusMessageId(null)}
            onFocusMessage={id => {
              setThreadRootId(null);
              setFocusMessageId(id);
            }}
          />
        ) : (
          <div className="grid h-full place-items-center">
            {chats.error ? (
              <p className="px-6 text-center text-[12.5px] text-ink-3">The chat is unavailable right now.</p>
            ) : (
              <Spinner label="Loading chat" />
            )}
          </div>
        )}
      </aside>
      <div className="relative min-w-0 flex-1">
        {catalogOpen && metadata.data && (
          <div className="absolute inset-y-0 left-0 z-20 shadow-xl">
            <OperatorCatalog
              metadata={metadata.data}
              onAdd={type => add(metadata.data!, type)}
              onClose={() => setCatalogOpen(false)}
              disabled={readOnly}
            />
          </div>
        )}
        <WorkflowCanvas
          doc={previewDoc ?? session.doc}
          origin={origin}
          readOnly={readOnly || !!previewDoc}
          runStats={previewDoc ? null : runStats}
          runInFlight={execution.runInFlight}
          onRunToOperator={id => {
            if (execution.run(id)) {
              setResultOperatorId(id);
              setResultsOpen(true);
            }
          }}
          typeLabels={typeLabels}
          typeCategories={typeCategories}
          selection={liveSelection}
          onSelectionChange={ids => {
            setSelection(ids);
            session.setSelection(ids);
          }}
          remoteSelections={remoteSelections}
          remoteCursors={remoteCursors}
          onCursorMove={session.setCursor}
          onDropOperator={(type, position) => metadata.data && add(metadata.data, type, position)}
          highlighted={highlighted}
          pins={pins}
          onOpenPin={id => {
            const pin = pins[id];
            if (pin) {
              if (activeIsPrivate && generalChat) setChosenChatId(generalChat.id);
              setDraftComment(null);
              setThreadRootId(pin.latestRootId);
            }
          }}
          // undefined until the agent state loaded: proposals pending at page load are not animated as new.
          suggestions={agentState.data ? suggestions : undefined}
          // A version preview shows that version only.
          hideSuggestions={hideSuggestions || !!previewDoc}
          followAgent={followAgent}
          focusSuggestionId={focusSuggestionId}
          onExitFocus={() => setFocusId(null)}
          onOpenSuggestion={openSuggestion}
          locks={locks}
          annotations={agentState.data?.annotations}
          onResolveAnnotation={canWrite ? id => resolveAnnotation.mutate(id) : undefined}
          onOpenAnnotationMessage={a => {
            if (!a.messageId) return;
            // The note's chat may be another channel, or someone else's private chat (then it can't be opened).
            if (a.chatId && a.chatId !== activeChatId) {
              if (!chats.data?.some(c => c.id === a.chatId)) return;
              setChosenChatId(a.chatId);
            }
            setDraftComment(null);
            setThreadRootId(a.messageId);
          }}
          commentMode={tool === "comment"}
          onComment={id => {
            setTool("select");
            if (!id) return;
            if (activeIsPrivate && generalChat) setChosenChatId(generalChat.id);
            setThreadRootId(null);
            setDraftComment({ operatorId: id, label: operatorLabel(id) ?? id });
          }}
        />

        <CanvasToolbar
          tool={tool}
          onTool={setTool}
          catalogOpen={catalogOpen}
          onToggleCatalog={() => setCatalogOpen(o => !o)}
          suggestionCount={suggestions.length}
          hideSuggestions={hideSuggestions}
          followAgent={followAgent}
          onToggleFollowAgent={() => setFollowAgent(!followAgent)}
          onToggleSuggestions={() => {
            setHideSuggestions(!hideSuggestions);
            setFocusId(null);
          }}
          bottom={resultsOpen ? 296 : 48}
        />

        <div className="pointer-events-none absolute top-3 left-3 z-10 flex items-center gap-2">
          <StatusPill status={session.status} readOnly={session.readOnly} />
          {agentState.data && (
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="pointer-events-auto flex cursor-pointer items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-[11.5px] text-ink-2 hover:text-ink"
              title="Texera agent settings"
            >
              <Sparkles size={12} className="text-ai" />
              {agentState.data.settings.edit === "auto" ? "Texera applies changes" : "Texera proposes changes"}
            </button>
          )}
        </div>
        <div className="pointer-events-none absolute top-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2">
          <div className="pointer-events-auto">
            <RunToolbar
              units={unit.units ?? []}
              cuid={unit.cuid}
              onSelectUnit={unit.select}
              state={execution.executionState}
              connection={execution.connection}
              canRun={execution.canRun && !readOnly && !previewDoc}
              durationMs={execution.duration.ms}
              onRun={() => {
                if (execution.run()) {
                  setAgentRunView(null);
                  setResultsOpen(true);
                  if (!resultOperatorId) {
                    const terminals = terminalOperatorIds({
                      ...EMPTY_CONTENT,
                      operators: graph.operators,
                      links: graph.links,
                    });
                    setResultOperatorId(terminals[0] ?? null);
                  }
                }
              }}
              onPause={execution.pause}
              onResume={execution.resume}
              onStop={execution.stop}
              unitsLoading={unit.isLoading}
              noUnitsHint={
                execution.warehouseRequired
                  ? "No warehouse yet. Create one in Texera to run workflows."
                  : "No computing unit yet. Create one in Texera to run workflows."
              }
            />
          </div>
          <button
            type="button"
            onClick={() => {
              setVersionsOpen(o => !o);
              setPreviewVid(null);
            }}
            className="pointer-events-auto flex cursor-pointer items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-[11.5px] text-ink-2 hover:text-ink"
            title="Version history"
            aria-pressed={versionsOpen}
          >
            <History size={12} /> History
          </button>
        </div>
        {versionsOpen && (
          <div className="absolute top-14 right-3 bottom-16 z-20 w-[320px]">
            <VersionsPanel
              versions={versions.data ?? []}
              loading={versions.isLoading}
              selectedVid={previewVid}
              onSelect={setPreviewVid}
              canRestore={canWrite}
              restoring={restore.isPending}
              error={restore.error ? `Couldn't restore: ${restore.error.message}` : null}
              onRestore={vid =>
                restore.mutate(vid, {
                  onSuccess: () => {
                    setPreviewVid(null);
                    setVersionsOpen(false);
                  },
                })
              }
              onClone={vid => cloneVersion.mutate({ vid })}
              onClose={() => {
                setVersionsOpen(false);
                setPreviewVid(null);
              }}
            />
          </div>
        )}
        <div className="absolute right-0 bottom-0 left-0 z-10">
          <ResultsDock
            wid={wid}
            open={resultsOpen}
            onToggle={() => setResultsOpen(o => !o)}
            execution={execution}
            operators={composerOperators}
            activeOperatorId={resultOperatorId}
            onSelectOperator={id => {
              setResultOperatorId(id);
              if (agentRunView) setAgentRunView({ ...agentRunView, operatorId: id });
            }}
            agentRun={agentRunView}
          />
        </div>
        {agentState.data && (
          <AgentSettingsDialog
            open={settingsOpen}
            settings={agentState.data.settings}
            canEdit={canWrite}
            saving={updateSettings.isPending}
            error={updateSettings.error ? `Couldn't save: ${updateSettings.error.message}` : null}
            onSave={changes => updateSettings.mutate(changes, { onSuccess: () => setSettingsOpen(false) })}
            onClose={() => setSettingsOpen(false)}
          />
        )}

        <PeerList peers={session.peers} />

        {session.status === "connecting" && (
          <div className="absolute inset-0 z-20 grid place-items-center bg-canvas/60">
            <Spinner label="Joining the workflow" />
          </div>
        )}
      </div>
      {selectedOp && selectedSchema && (
        <PropertyPanel
          key={selectedOp.operatorID}
          doc={session.doc}
          operatorID={selectedOp.operatorID}
          schema={selectedSchema}
          origin={origin}
          readOnly={readOnly}
          lockedBy={locks?.[selectedOp.operatorID]?.holderLabel ?? null}
          onBreakLock={canWrite ? () => breakLock.mutate(selectedOp.operatorID) : undefined}
          onClose={() => selectOperators([])}
        />
      )}
    </div>
  );
}

const EMPTY_CONTENT = {
  operators: [],
  operatorPositions: {},
  links: [],
  commentBoxes: [],
  settings: { dataTransferBatchSize: 400, executionMode: "PIPELINED" as const },
};

function StatusPill({ status, readOnly }: { status: string; readOnly: boolean }) {
  if (status === "offline") {
    return (
      <span className="pointer-events-auto flex items-center gap-1.5 rounded-full border border-warn/50 bg-surface px-2.5 py-1 text-[11.5px] text-warn">
        <WifiOff size={12} /> Reconnecting… editing resumes when back online
      </span>
    );
  }
  if (readOnly && status === "synced") {
    return (
      <span className="pointer-events-auto flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-[11.5px] text-ink-2">
        <Eye size={12} /> View only
      </span>
    );
  }
  return null;
}

function PeerList({ peers }: { peers: Peer[] }) {
  if (!peers.length) return null;
  return (
    <div className="absolute top-3 right-3 z-10 flex items-center gap-2 rounded-full border border-line bg-surface py-1 pr-3 pl-1 shadow-sm">
      <span className="flex -space-x-1.5">
        {peers.slice(0, 5).map(p => (
          <span key={p.clientId} title={p.user.name} className={cn("rounded-full ring-2 ring-surface")}>
            <Avatar name={p.user.name} color={p.user.color} size={22} />
          </span>
        ))}
      </span>
      <span className="text-[11.5px] text-ink-2">
        {peers.length === 1 ? `${peers[0].user.name} is here` : `${peers.length} others here`}
      </span>
    </div>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="flex h-full flex-col items-center justify-center gap-2 p-10 text-center">{children}</div>;
}

/** Figma-style tools at the bottom of the canvas: select (V), comment (C), operator catalog. */
function CanvasToolbar({
  tool,
  onTool,
  catalogOpen,
  onToggleCatalog,
  suggestionCount,
  hideSuggestions,
  onToggleSuggestions,
  followAgent,
  onToggleFollowAgent,
  bottom,
}: {
  tool: "select" | "comment";
  onTool(t: "select" | "comment"): void;
  catalogOpen: boolean;
  onToggleCatalog(): void;
  /** Pending proposals + live drafts on the canvas. */
  suggestionCount: number;
  hideSuggestions: boolean;
  onToggleSuggestions(): void;
  /** Camera follows Texera's edits while it drafts. */
  followAgent: boolean;
  onToggleFollowAgent(): void;
  /** Distance from the bottom edge, so the results drawer never covers the tools. */
  bottom: number;
}) {
  const btn = (active: boolean) =>
    cn(
      "flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-[12px] text-ink-2 hover:bg-paper",
      active && "bg-agent text-on-accent hover:bg-agent",
    );
  return (
    <div
      style={{ bottom }}
      className="absolute left-1/2 z-10 flex -translate-x-1/2 items-center gap-0.5 rounded-xl border border-line bg-surface p-1 shadow-lg"
    >
      <button type="button" className={btn(tool === "select")} onClick={() => onTool("select")} title="Select (V)">
        <MousePointer2 size={14} /> Select
      </button>
      <button type="button" className={btn(tool === "comment")} onClick={() => onTool("comment")} title="Comment (C)">
        <MessageSquarePlus size={14} /> Comment
      </button>
      <span className="mx-1 h-5 w-px bg-line" />
      <button type="button" className={btn(catalogOpen)} onClick={onToggleCatalog} title="Operators">
        <Boxes size={14} /> Operators
      </button>
      <button
        type="button"
        className={btn(false)}
        onClick={onToggleSuggestions}
        aria-pressed={hideSuggestions}
        title={hideSuggestions ? "Show Texera's suggestions on the canvas" : "Hide Texera's suggestions (only for you)"}
      >
        {hideSuggestions ? <EyeOff size={14} /> : <Sparkles size={14} className="text-ai" />}
        {hideSuggestions ? "Suggestions hidden" : "Suggestions"}
        {suggestionCount > 0 && (
          <span className="rounded-full bg-ai/15 px-1.5 text-[10.5px] font-semibold text-ai">{suggestionCount}</span>
        )}
      </button>
      <button
        type="button"
        className={btn(followAgent)}
        onClick={onToggleFollowAgent}
        aria-pressed={followAgent}
        title={followAgent ? "Stop following Texera's edits" : "Move the view to what Texera is editing"}
      >
        <Crosshair size={14} /> Follow Texera
      </button>
      {tool === "comment" && (
        <span className="px-2 text-[11.5px] text-ink-3">Click an operator to comment · Esc to cancel</span>
      )}
    </div>
  );
}

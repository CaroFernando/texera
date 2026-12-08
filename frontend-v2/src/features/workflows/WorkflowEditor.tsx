import { addOperator, newOperatorFromSchema, type OperatorMetadata, type Point } from "@texera-v2/protocol";
import { Boxes, Eye, MessageSquarePlus, MousePointer2, Sparkles, WifiOff } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Avatar } from "@/components/ui/avatar";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/components/ui/cn";
import { WorkflowCanvas } from "@/features/canvas/WorkflowCanvas";
import { useWorkflowGraph } from "@/features/canvas/use-workflow-graph";
import { OperatorCatalog } from "@/features/operator-catalog/OperatorCatalog";
import { PropertyPanel } from "@/features/properties/PropertyPanel";
import { useCollabDoc, type Peer } from "@/features/collab/useCollabDoc";
import { useOperatorMetadata } from "@/lib/query";
import { useSession } from "@/lib/session";
import { nextDropPosition, remoteCursorsOf, remoteSelectionsOf } from "./presence";
import { colorFor } from "@/components/ui/avatar-utils";
import { useChatEvents, useChats, useComments, useMembers } from "@/features/chat-data";
import type { CommentPin } from "@/features/canvas/flow-mapping";
import { ChatPanel, type DraftComment } from "./ChatPanel";
import { ProposalSlot } from "./ProposalSlot";
import { AgentSettingsDialog } from "@/features/agent-settings";
import {
  locksByOperator,
  proposalById,
  useBreakLock,
  useResolveAnnotation,
  useUpdateAgentSettings,
  useWorkflowAgentState,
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
  const activeChatId = chosenChatId ?? chats.data?.[0]?.id ?? null;
  const chatIds = useMemo(() => (chats.data ?? []).map(c => c.id), [chats.data]);
  const events = useChatEvents({ wid, chatIds, activeChatId });
  const members = useMembers(wid);
  const comments = useComments(activeChatId);

  // ---- agent proposals, locks, annotations (M5) ----
  const agentState = useWorkflowAgentState(wid);
  const breakLock = useBreakLock(wid);
  const resolveAnnotation = useResolveAnnotation();
  const updateSettings = useUpdateAgentSettings(wid);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const previewProposal = previewId && agentState.data ? proposalById(agentState.data, previewId) : undefined;
  // Only pending proposals can be previewed; the memo keeps the commands array stable for the canvas.
  const preview = useMemo(
    () =>
      previewProposal?.status === "pending"
        ? {
            proposalId: previewProposal.id,
            commands: previewProposal.commands,
            label: `proposal #${previewProposal.number}`,
          }
        : null,
    [previewProposal],
  );
  const locks = useMemo(() => (agentState.data ? locksByOperator(agentState.data) : undefined), [agentState.data]);
  const canWrite = agentState.data?.canWrite ?? false;

  const operatorLabel = (id: string) => {
    const op = graph.operators.find(o => o.operatorID === id);
    return op ? op.customDisplayName || typeLabels[op.operatorType] || op.operatorType : undefined;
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
            renderProposal={id => (
              <ProposalSlot
                proposalId={id}
                state={agentState.data}
                operatorName={operatorLabel}
                typeName={type => typeLabels[type]}
                previewId={preview?.proposalId ?? null}
                onPreview={setPreviewId}
                onHoverOperators={setHighlighted}
                meUid={user.uid}
                meIsOwner={(members.data ?? []).some(m => m.uid === user.uid && m.access === "OWNER")}
              />
            )}
            chats={chats.data}
            activeChatId={activeChatId}
            onSelectChat={id => {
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
            }}
            draftComment={draftComment}
            onDraftCommentDone={rootId => {
              setDraftComment(null);
              setThreadRootId(rootId);
            }}
            typing={events.typing}
            sendTyping={events.sendTyping}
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
          doc={session.doc}
          origin={origin}
          readOnly={readOnly}
          typeLabels={typeLabels}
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
              setDraftComment(null);
              setThreadRootId(pin.latestRootId);
            }
          }}
          preview={preview}
          locks={locks}
          annotations={agentState.data?.annotations}
          onResolveAnnotation={canWrite ? id => resolveAnnotation.mutate(id) : undefined}
          onOpenAnnotationMessage={a => {
            if (!a.messageId) return;
            setDraftComment(null);
            setThreadRootId(a.messageId);
          }}
          commentMode={tool === "comment"}
          onComment={id => {
            setTool("select");
            if (!id) return;
            setThreadRootId(null);
            setDraftComment({ operatorId: id, label: operatorLabel(id) ?? id });
          }}
        />

        <CanvasToolbar
          tool={tool}
          onTool={setTool}
          catalogOpen={catalogOpen}
          onToggleCatalog={() => setCatalogOpen(o => !o)}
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
              <Sparkles size={12} className="text-agent" />
              {agentState.data.settings.edit === "auto" ? "Texera applies changes" : "Texera proposes changes"}
            </button>
          )}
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
}: {
  tool: "select" | "comment";
  onTool(t: "select" | "comment"): void;
  catalogOpen: boolean;
  onToggleCatalog(): void;
}) {
  const btn = (active: boolean) =>
    cn(
      "flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-[12px] text-ink-2 hover:bg-paper",
      active && "bg-agent text-on-accent hover:bg-agent",
    );
  return (
    <div className="absolute bottom-4 left-1/2 z-10 flex -translate-x-1/2 items-center gap-0.5 rounded-xl border border-line bg-surface p-1 shadow-lg">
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
      {tool === "comment" && (
        <span className="px-2 text-[11.5px] text-ink-3">Click an operator to comment · Esc to cancel</span>
      )}
    </div>
  );
}

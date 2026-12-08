import { addOperator, newOperatorFromSchema, type OperatorMetadata, type Point } from "@texera-v2/protocol";
import { Boxes, Eye, WifiOff } from "lucide-react";
import { useMemo, useState } from "react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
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

export function WorkflowEditor({ wid }: { wid: number }) {
  const token = useSession(s => s.token);
  const user = useSession(s => s.user);
  const session = useCollabDoc(wid, token, user ? { uid: user.uid, name: user.name || user.email } : null);
  const metadata = useOperatorMetadata();
  const [selection, setSelection] = useState<string[]>([]);
  const [catalogOpen, setCatalogOpen] = useState(true);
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
      {catalogOpen && metadata.data && (
        <OperatorCatalog
          metadata={metadata.data}
          onAdd={type => add(metadata.data!, type)}
          onClose={() => setCatalogOpen(false)}
          disabled={readOnly}
        />
      )}
      <div className="relative min-w-0 flex-1">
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
        />

        <div className="pointer-events-none absolute top-3 left-3 z-10 flex items-center gap-2">
          {!catalogOpen && (
            <Button size="sm" className="pointer-events-auto" onClick={() => setCatalogOpen(true)}>
              <Boxes size={14} /> Operators
            </Button>
          )}
          <StatusPill status={session.status} readOnly={session.readOnly} />
        </div>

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
          onClose={() => {
            setSelection([]);
            session.setSelection([]);
          }}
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

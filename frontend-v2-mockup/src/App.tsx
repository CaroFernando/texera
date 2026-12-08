import { useEffect } from "react";
import { ReactFlowProvider } from "@xyflow/react";
import { useStore } from "@/store";
import { onUserMessage, startPresenceSim } from "@/sim/agent";
import { useIsDark } from "@/components/ui";
import { Workspace } from "@/layouts/Workspace";
import { NavRail, TopBar } from "@/components/Panels";

export default function App() {
  useEffect(() => startPresenceSim(), []);
  const dark = useIsDark();
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);
  const g2 = useStore((s) => s.g2);
  useEffect(() => {
    document.documentElement.classList.toggle("g2", g2);
  }, [g2]);
  return (
    <ReactFlowProvider>
      <div className="flex h-full">
        <NavRail />
        <div className="flex min-w-0 flex-1 flex-col">
          <TopBar />
          <Workspace />
        </div>
      </div>
    </ReactFlowProvider>
  );
}

// Demo hooks for screenshots: ?proposal shows a pending proposal, ?select=<id> selects an operator, ?ethread=op:<id> opens a thread, ?comment turns on the comment tool.
const q = new URLSearchParams(location.search);
if (q.has("proposal")) {
  const s = useStore.getState();
  const p = s.nextProposal();
  if (p) {
    s.addProposal(p);
    s.pushMessage({ id: "demo-p", kind: "proposal", author: "texera", at: "09:31", parts: [], proposalId: p.id });
  }
}
if (q.get("g2")) useStore.getState().setG2(q.get("g2") !== "0");
if (q.get("theme")) useStore.getState().setTheme(q.get("theme") as "light" | "dark" | "system");
if (q.get("select")) useStore.getState().setSelection([q.get("select")!]);
if (q.get("ethread")) useStore.getState().setThread(q.get("ethread"));
if (q.has("comment")) useStore.getState().setTool("comment");
// ?say=<text> posts a message as "You" after load (e.g. ?say=@Texera keep the transfer students), ?accept auto-accepts.
if (q.get("say")) {
  setTimeout(async () => {
    const s = useStore.getState();
    const text = q.get("say")!;
    const parts = text.startsWith("@Texera")
      ? [{ t: "mention" as const, id: "texera" }, { t: "text" as const, v: text.slice(7) }]
      : [{ t: "text" as const, v: text }];
    const msg = { id: "demo-say", kind: "msg" as const, author: "me", at: "09:40", parts, about: s.selection.length ? s.selection : undefined };
    s.pushMessage(msg);
    await onUserMessage(msg);
    if (q.has("accept")) {
      const p = useStore.getState().proposals.find((x) => x.status === "pending");
      if (p) useStore.getState().decideProposal(p.id, true);
    }
  }, 300);
}

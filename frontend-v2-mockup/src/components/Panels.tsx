import { useState } from "react";
import { Boxes, Database, GitBranch, History, LayoutGrid, Settings, ChevronDown, ChevronRight, Lock, Play, Search, Share2, Sparkles, Table2, X, Loader2, Sun, Moon, Monitor } from "lucide-react";
import { ACTORS, CATALOG, CATEGORY_LABEL, SAMPLE_ROWS, type Category } from "@/mock/data";
import { lockedBy, pendingProposal, useStore } from "@/store";
import { simulateRun } from "@/sim/agent";
import { Avatar, Button, OpIcon, cn } from "./ui";

export function TopBar() {
  const running = useStore((s) => s.running);
  const follow = useStore((s) => s.follow);
  const setFollow = useStore((s) => s.setFollow);
  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line bg-topbar px-3">
      <div className="flex items-center gap-2">
        <span className="text-[13px] text-ink-3">Learning Lab /</span>
        <span className="text-[13.5px] font-semibold">Student performance 2025</span>
        <span className="rounded bg-ok/10 px-1.5 text-[10.5px] font-medium text-ok">saved</span>
      </div>

      <div className="ml-auto flex items-center gap-2">
        <div className="flex -space-x-1.5">
          {["ana", "ben", "me", "texera"].map((id) => (
            <button
              key={id}
              title={id === "me" ? "You" : `Follow ${ACTORS[id].name}`}
              onClick={() => id !== "me" && setFollow(follow === id ? null : id)}
              className={cn("cursor-pointer rounded-full transition hover:-translate-y-0.5", follow === id && "ring-2 ring-agent")}
            >
              <Avatar id={id} size={26} ring />
            </button>
          ))}
        </div>
        <CornerToggle />
        <ThemeToggle />
        <Button size="md">
          <Share2 size={14} /> Share
        </Button>
        <Button variant="primary" size="md" onClick={() => void simulateRun()} disabled={running}>
          {running ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />} Run
        </Button>
      </div>
    </header>
  );
}

/** Floats over the canvas, so the chat never has to give up its space to properties. */
export function Inspector({ className }: { className?: string }) {
  const sel = useStore((s) => s.selection);
  const node = useStore((s) => s.nodes.find((n) => n.id === s.selection[0]));
  const lock = useStore((s) => (node ? lockedBy(s, node.id) : undefined));
  const setProp = useStore((s) => s.setProp);
  const setSelection = useStore((s) => s.setSelection);
  const setResultsOpen = useStore((s) => s.setResultsOpen);
  const proposalOpen = useStore((s) => !!pendingProposal(s));
  if (sel.length !== 1 || !node) return null;
  return (
    <div className={cn("w-[300px] rounded-xl border border-line bg-surface shadow-xl", className, proposalOpen && "top-[76px]")}>
      <div className="flex items-center gap-2 border-b border-line px-3 py-2.5">
        <OpIcon type={node.type} size={15} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-semibold">{node.label}</div>
          <div className="text-[11px] text-ink-3">{CATALOG[node.type]?.desc}</div>
        </div>
        <button className="cursor-pointer text-ink-3 hover:text-ink" onClick={() => setSelection([])}>
          <X size={14} />
        </button>
      </div>
      {lock && (
        <div className="flex items-center gap-1.5 bg-lock-soft px-3 py-1.5 text-[11.5px] text-lock">
          <Lock size={12} /> {ACTORS[lock].name} has a pending change here. Editing is paused.
        </div>
      )}
      <div className="space-y-2.5 p-3">
        {Object.entries(node.props).map(([k, v]) => (
          <label key={k} className="block">
            <span className="text-[11px] font-medium text-ink-2">{k}</span>
            <input
              disabled={!!lock}
              value={v}
              onChange={(e) => setProp(node.id, k, e.target.value)}
              className="mt-0.5 block w-full rounded-md border border-line bg-paper px-2 py-1 font-mono text-[12px] outline-none focus:border-ink/40 disabled:opacity-60"
            />
          </label>
        ))}
        {Object.keys(node.props).length === 0 && <div className="text-[12px] text-ink-3">No properties yet.</div>}
      </div>
      {node.annotations.length > 0 && (
        <div className="border-t border-line p-3">
          <div className="mb-1.5 text-[11px] font-medium text-ink-2">Why this exists</div>
          {node.annotations.map((a) => (
            <div key={a.id} className="mb-2 flex gap-2 text-[12px] leading-snug text-ink-2">
              <Avatar id={a.by} size={18} />
              <span>{a.text}</span>
            </div>
          ))}
        </div>
      )}
      <div className="flex gap-2 border-t border-line p-2">
        <Button size="sm" variant="ghost" onClick={() => setResultsOpen(true)}>
          <Table2 size={13} /> Results
        </Button>
      </div>
    </div>
  );
}


export function ResultsDrawer() {
  const open = useStore((s) => s.resultsOpen);
  const setOpen = useStore((s) => s.setResultsOpen);
  const node = useStore((s) => s.nodes.find((n) => n.id === s.selection[0]) ?? s.nodes.find((n) => n.type === "aggregate"));
  if (!node) return null;
  const rows = SAMPLE_ROWS[node.id] ?? SAMPLE_ROWS["agg-1"];
  const cols = Object.keys(rows[0]);
  return (
    <div className={cn("shrink-0 border-t border-line bg-surface transition-[height]", open ? "h-56" : "h-9")}>
      <button onClick={() => setOpen(!open)} className="flex h-9 w-full cursor-pointer items-center gap-2 px-3 text-[12px] text-ink-2">
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        <Table2 size={13} /> Results · <OpIcon type={node.type} size={12} />
        <span className="font-medium text-ink">{node.label}</span>
        {node.rows && <span className="font-mono text-ink-3">{node.rows.out.toLocaleString()} rows</span>}
      </button>
      {open && (
        <div className="h-[calc(100%-36px)] overflow-auto px-3 pb-2">
          <table className="w-full font-mono text-[12px]">
            <thead>
              <tr>
                {cols.map((c) => (
                  <th key={c} className="sticky top-0 border-b border-line bg-surface py-1 pr-6 text-left font-medium text-ink-3">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className="hover:bg-paper">
                  {cols.map((c) => (
                    <td key={c} className={cn("border-b border-line/60 py-1 pr-6", r[c] === "" && "text-err")}>
                      {r[c] === "" ? "∅ empty" : String(r[c])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function Catalog({ onClose }: { onClose?: () => void }) {
  const [q, setQ] = useState("");
  const addNode = useStore((s) => s.addNode);
  const groups = Object.entries(CATALOG).reduce<Record<string, [string, (typeof CATALOG)[string]][]>>((acc, e) => {
    if (q && !`${e[1].name} ${e[1].desc}`.toLowerCase().includes(q.toLowerCase())) return acc;
    (acc[e[1].category] ??= []).push(e);
    return acc;
  }, {});
  return (
    <div className="flex h-full w-[260px] flex-col border-r border-line bg-sidebar">
      <div className="flex items-center gap-2 p-2.5">
        <div className="flex flex-1 items-center gap-1.5 rounded-lg border border-line bg-paper px-2">
          <Search size={13} className="text-ink-3" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find an operator" className="h-7 flex-1 bg-transparent text-[12.5px] outline-none" />
        </div>
        {onClose && (
          <button onClick={onClose} className="cursor-pointer text-ink-3 hover:text-ink">
            <X size={14} />
          </button>
        )}
      </div>
      <div className="flex-1 overflow-auto px-2 pb-3">
        {Object.entries(groups).map(([cat, items]) => (
          <div key={cat} className="mt-2">
            <div className="px-1.5 pb-1 text-[10.5px] font-semibold tracking-wide text-ink-3 uppercase">{CATEGORY_LABEL[cat as Category]}</div>
            {items.map(([type, m]) => (
              <button
                key={type}
                onClick={() => addNode(type, m.name)}
                className="flex w-full cursor-pointer items-start gap-2 rounded-lg px-1.5 py-1.5 text-left hover:bg-paper"
              >
                <span className="mt-0.5">
                  <OpIcon type={type} />
                </span>
                <span>
                  <span className="block text-[12.5px] font-medium">{m.name}</span>
                  <span className="block text-[11px] leading-tight text-ink-3">{m.desc}</span>
                </span>
              </button>
            ))}
          </div>
        ))}
      </div>
      <div className="border-t border-line p-2.5 text-[11px] leading-snug text-ink-3">
        <Sparkles size={11} className="mr-1 inline text-agent" />
        Not sure what you need? Describe it in the chat and mention @Texera.
      </div>
    </div>
  );
}

function ThemeToggle() {
  const theme = useStore((s) => s.theme);
  const setTheme = useStore((s) => s.setTheme);
  const opts = [
    { v: "light" as const, I: Sun, label: "Light" },
    { v: "dark" as const, I: Moon, label: "Dark" },
    { v: "system" as const, I: Monitor, label: "Match system" },
  ];
  return (
    <div className="inline-flex rounded-lg bg-ink/[0.07] p-0.5">
      {opts.map(({ v, I, label }) => (
        <button
          key={v}
          title={label}
          onClick={() => setTheme(v)}
          className={cn("grid h-7 w-7 cursor-pointer place-items-center rounded-md text-ink-3", theme === v && "bg-surface text-ink shadow-sm")}
        >
          <I size={14} />
        </button>
      ))}
    </div>
  );
}

/** Compare G2 (squircle) corners with plain circular ones. */
function CornerToggle() {
  const g2 = useStore((s) => s.g2);
  const setG2 = useStore((s) => s.setG2);
  const supported = typeof CSS !== "undefined" && CSS.supports("corner-shape", "squircle");
  return (
    <button
      onClick={() => setG2(!g2)}
      disabled={!supported}
      title={supported ? (g2 ? "G2 continuous corners (click for circular)" : "Circular corners (click for G2)") : "This browser does not support corner-shape"}
      className={cn(
        "h-8 cursor-pointer rounded-lg border px-2.5 font-mono text-[11.5px] font-semibold disabled:cursor-not-allowed disabled:opacity-40",
        g2 ? "border-agent/50 bg-agent-soft text-agent" : "border-line-strong bg-surface text-ink-3"
      )}
    >
      {g2 ? "G2" : "G1"}
    </button>
  );
}

/** App-wide navigation rail on the brand sidebar color (--sidebar-bg). */
export function NavRail() {
  const catalogOpen = useStore((s) => s.catalogOpen);
  const setCatalogOpen = useStore((s) => s.setCatalogOpen);
  const items = [
    { icon: LayoutGrid, label: "Workflows" },
    { icon: Boxes, label: "Operators", active: catalogOpen, onClick: () => setCatalogOpen(!catalogOpen) },
    { icon: Database, label: "Datasets" },
    { icon: History, label: "Versions" },
    { icon: GitBranch, label: "Runs" },
    { icon: Sparkles, label: "Agents" },
  ];
  return (
    <nav className="flex w-[52px] shrink-0 flex-col items-center gap-1 border-r border-line bg-sidebar py-2.5 text-sidebar-ink">
      <img src="/brand/texera-mark.svg" alt="Apache Texera" title="Apache Texera" className="mb-2 h-9 w-auto select-none" draggable={false} />
      {items.map(({ icon: I, label, active, onClick }) => (
        <button
          key={label}
          title={label}
          onClick={onClick}
          className={cn(
            "grid h-9 w-9 cursor-pointer place-items-center rounded-lg transition hover:bg-ink/[0.08] hover:text-ink",
            active && "bg-agent-soft text-ink"
          )}
        >
          <I size={17} />
        </button>
      ))}
      <span className="flex-1" />
      <button title="Settings" className="grid h-9 w-9 cursor-pointer place-items-center rounded-lg hover:bg-ink/[0.08] hover:text-ink">
        <Settings size={17} />
      </button>
      <Avatar id="me" size={28} />
    </nav>
  );
}

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ArrowUp, AtSign, Check, Hash, SmilePlus, Sparkles, Square, ThumbsUp, X } from "lucide-react";
import { ACTORS, type Msg, type Part } from "@/mock/data";
import { now, pendingProposal, uid, useStore } from "@/store";
import { onUserMessage } from "@/sim/agent";
import { Avatar, Button, OpIcon, cn } from "../ui";

const NO_VOTES: string[] = [];

/* ---------- inline parts ---------- */

export function OpChip({ id }: { id: string }) {
  const node = useStore((s) => s.nodes.find((n) => n.id === id));
  const ghost = useStore((s) => pendingProposal(s)?.changes.find((c) => c.kind === "add" && c.node.id === id));
  const setHover = useStore((s) => s.setHover);
  const setSelection = useStore((s) => s.setSelection);
  const label = node?.label ?? (ghost && ghost.kind === "add" ? ghost.node.label : "deleted operator");
  return (
    <button
      onMouseEnter={() => setHover([id])}
      onMouseLeave={() => setHover([])}
      onClick={() => node && setSelection([id])}
      className={cn(
        "mx-0.5 inline-flex translate-y-[2px] cursor-pointer items-center gap-1 rounded-md border border-line bg-paper px-1.5 py-[1px] text-[12px] font-medium text-ink hover:border-agent hover:bg-agent-soft",
        !node && !ghost && "line-through opacity-60"
      )}
    >
      <OpIcon type={node?.type ?? (ghost && ghost.kind === "add" ? ghost.node.type : "udf")} size={11} />
      {label}
    </button>
  );
}

function Mention({ id }: { id: string }) {
  const a = ACTORS[id];
  return (
    <span className="mention font-semibold" style={{ color: a.kind === "agent" && a.id === "texera" ? "var(--tx-accent)" : a.color }}>
      @{a.name.split(" ")[0]}
    </span>
  );
}

export function Parts({ parts, streaming }: { parts: Part[]; streaming?: boolean }) {
  return (
    <span className={cn(streaming && "caret")}>
      {parts.map((p, i) =>
        p.t === "text" ? <span key={i}>{p.v}</span> : p.t === "op" ? <OpChip key={i} id={p.id} /> : <Mention key={i} id={p.id} />
      )}
    </span>
  );
}

/* ---------- messages ---------- */

export function ProposalCard({ id }: { id: string }) {
  const p = useStore((s) => s.proposals.find((x) => x.id === id));
  const decide = useStore((s) => s.decideProposal);
  const setHover = useStore((s) => s.setHover);
  const votes = useStore((s) => s.votes[id]) ?? NO_VOTES;
  const vote = useStore((s) => s.vote);
  if (!p) return null;
  const ids = p.changes.map((c) => (c.kind === "add" ? c.node.id : c.nodeId));
  return (
    <div
      onMouseEnter={() => setHover(ids)}
      onMouseLeave={() => setHover([])}
      className={cn(
        "rounded-xl border bg-surface p-3",
        p.status === "pending" ? "border-agent/40 shadow-[0_0_0_3px_var(--color-agent-soft)]" : "border-line"
      )}
    >
      <div className="flex items-center gap-2 text-[12px] font-semibold">
        <Sparkles size={13} className="text-agent" /> Suggestion
        <span
          className={cn(
            "ml-auto rounded-full px-2 py-0.5 text-[10.5px] font-medium",
            p.status === "pending" && "bg-agent-soft text-agent",
            p.status === "accepted" && "bg-ok/10 text-ok",
            p.status === "rejected" && "bg-ink/[0.06] text-ink-3"
          )}
        >
          {p.status}
        </span>
      </div>
      <div className="mt-1 text-[13px] font-medium">{p.summary}</div>
      <ol className="mt-2 space-y-1.5">
        {p.changes.map((c, i) => (
          <li key={i} className="flex gap-2 text-[12px] leading-snug">
            <span className={cn("mt-[1px] font-mono font-bold", c.kind === "add" ? "text-ok" : "text-lock")}>
              {c.kind === "add" ? "+" : "~"}
            </span>
            <div>
              <OpChip id={c.kind === "add" ? c.node.id : c.nodeId} />
              <div className="text-ink-2">{c.rationale}</div>
            </div>
          </li>
        ))}
      </ol>
      {p.status === "pending" && (
        <div className="mt-3 flex items-center gap-2 rounded-lg bg-paper px-2 py-1.5 text-[11.5px] text-ink-2">
          <button
            onClick={() => vote(p.id, "me")}
            className={cn(
              "flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md border px-2 py-0.5 font-medium",
              votes.includes("me") ? "border-agent bg-agent-soft text-agent" : "border-line-strong bg-surface hover:border-agent"
            )}
          >
            <ThumbsUp size={11} /> {votes.includes("me") ? "You agree" : "I agree"}
          </button>
          {votes.length > 0 ? (
            <span className="flex items-center gap-1">
              <span className="flex -space-x-1">
                {votes.map((a) => (
                  <Avatar key={a} id={a} size={16} ring />
                ))}
              </span>
              {votes.length} of 3 people agree
            </span>
          ) : (
            <span className="text-ink-3">Let the team weigh in before deciding</span>
          )}
        </div>
      )}
      {p.status === "pending" && (
        <div className="mt-2 flex gap-2">
          <Button variant="agent" size="sm" onClick={() => decide(p.id, true)}>
            <Check size={13} /> Accept
          </Button>
          <Button size="sm" onClick={() => decide(p.id, false)}>
            Reject
          </Button>
          <span className="ml-auto self-center text-[11px] text-ink-3">Any editor can decide</span>
        </div>
      )}
    </div>
  );
}


export function AgentStatusLine({ chat }: { chat?: string }) {
  const agent = useStore((s) => s.agent);
  const focusLabel = useStore((s) => s.nodes.find((n) => n.id === s.agent.focus)?.label);
  const setAgent = useStore((s) => s.setAgent);
  if (agent.status === "idle" || agent.chat !== chat) return null;
  return (
    <div className="flex items-center gap-2 py-2 text-[12px] text-ink-2">
      <Avatar id="texera" size={20} />
      <span className="flex gap-0.5">
        {[0, 1, 2].map((i) => (
          <span key={i} className="h-1.5 w-1.5 animate-bounce rounded-full bg-agent" style={{ animationDelay: `${i * 120}ms` }} />
        ))}
      </span>
      Texera is {agent.status}
      {focusLabel && agent.status !== "thinking" && <> {focusLabel}</>}
      <button onClick={() => setAgent({ status: "idle" })} className="ml-auto flex cursor-pointer items-center gap-1 text-ink-3 hover:text-ink">
        <Square size={10} /> stop
      </button>
    </div>
  );
}

/* ---------- composer ---------- */

type Suggest = { kind: "@" | "#"; query: string };

export function Composer({
  anchor,
  threadOf,
  alsoToChannel,
  placeholder,
  autoFocus,
}: {
  anchor?: string;
  threadOf?: string;
  alsoToChannel?: boolean;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const [text, setText] = useState("");
  const [suggest, setSuggest] = useState<Suggest | null>(null);
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLTextAreaElement>(null);
  const nodes = useStore((s) => s.nodes);
  const selection = useStore((s) => s.selection);
  const setSelection = useStore((s) => s.setSelection);
  const push = useStore((s) => s.pushMessage);

  const options = useMemo(() => {
    if (!suggest) return [];
    const q = suggest.query.toLowerCase();
    if (suggest.kind === "@")
      return Object.values(ACTORS)
        .filter((a) => a.id !== "me" && a.name.toLowerCase().includes(q))
        .sort((x, y) => (x.kind === y.kind ? 0 : x.kind === "agent" ? -1 : 1))
        .map((a) => ({ id: a.id, label: a.name, token: `@${a.name.split(" ")[0]}`, agent: a.kind === "agent" }));
    return nodes.filter((n) => n.label.toLowerCase().includes(q)).map((n) => ({ id: n.id, label: n.label, token: `#${n.label}`, agent: false, type: n.type }));
  }, [suggest, nodes]);

  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);

  const onChange = (v: string) => {
    setText(v);
    const caret = ref.current?.selectionStart ?? v.length;
    const m = /(^|\s)([@#])([^\s@#]*)$/.exec(v.slice(0, caret));
    setSuggest(m ? { kind: m[2] as "@" | "#", query: m[3] } : null);
    setActive(0);
  };

  const pick = (token: string) => {
    const caret = ref.current?.selectionStart ?? text.length;
    const before = text.slice(0, caret).replace(/([@#])([^\s@#]*)$/, token + " ");
    setText(before + text.slice(caret));
    setSuggest(null);
    ref.current?.focus();
  };

  const send = () => {
    if (!text.trim()) return;
    const msg: Msg = { id: uid("m"), kind: "msg", author: "me", at: now(), parts: toParts(text, nodes), anchor, threadOf, alsoToChannel, about: selection.length ? selection : undefined };
    push(msg);
    setText("");
    setSuggest(null);
    void onUserMessage(msg);
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (suggest && options.length) {
      if (e.key === "ArrowDown") return (e.preventDefault(), setActive((active + 1) % options.length));
      if (e.key === "ArrowUp") return (e.preventDefault(), setActive((active - 1 + options.length) % options.length));
      if (e.key === "Enter" || e.key === "Tab") return (e.preventDefault(), pick(options[active].token));
      if (e.key === "Escape") return setSuggest(null);
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  };

  return (
    <div className="relative">
      {suggest && options.length > 0 && (
        <div className="absolute bottom-full left-0 z-20 mb-1 w-64 overflow-hidden rounded-lg border border-line bg-surface py-1 shadow-lg">
          <div className="px-2.5 pb-1 text-[10.5px] font-medium tracking-wide text-ink-3 uppercase">
            {suggest.kind === "@" ? "Mention a person or agent" : "Reference an operator"}
          </div>
          {options.map((o, i) => (
            <button
              key={o.id}
              onMouseDown={(e) => (e.preventDefault(), pick(o.token))}
              className={cn("flex w-full cursor-pointer items-center gap-2 px-2.5 py-1.5 text-left text-[13px]", i === active && "bg-paper")}
            >
              {suggest.kind === "@" ? <Avatar id={o.id} size={18} /> : <OpIcon type={(o as { type?: string }).type ?? "udf"} />}
              {o.label}
              {o.agent && <span className="ml-auto rounded bg-agent-soft px-1 text-[10px] text-agent">agent</span>}
            </button>
          ))}
        </div>
      )}
      <div className="rounded-xl border border-line-strong bg-surface focus-within:border-ink/40 focus-within:shadow-[0_0_0_3px_rgba(0,0,0,0.04)]">
        {selection.length > 0 && (
          <div className="flex flex-wrap items-center gap-1 border-b border-line px-2.5 py-1.5 text-[11.5px] text-ink-3">
            asking about {selection.map((id) => <OpChip key={id} id={id} />)}
            <button onClick={() => setSelection([])} className="ml-auto cursor-pointer hover:text-ink" title="Clear selection">
              <X size={12} />
            </button>
          </div>
        )}
        <textarea
          ref={ref}
          rows={2}
          value={text}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKey}
          placeholder={placeholder ?? "Message the team. Type @Texera to ask the agent, # to reference an operator"}
          className="block w-full resize-none bg-transparent px-3 pt-2.5 text-[13.5px] outline-none placeholder:text-ink-3"
        />
        <div className="flex items-center gap-1 px-2 pb-2">
          <Button variant="ghost" size="icon" className="h-7 w-7" title="Mention" onClick={() => onChange(text + (text.endsWith(" ") || !text ? "@" : " @"))}>
            <AtSign size={14} />
          </Button>
          <Button variant="ghost" size="icon" className="h-7 w-7" title="Reference operator" onClick={() => onChange(text + (text.endsWith(" ") || !text ? "#" : " #"))}>
            <Hash size={14} />
          </Button>
          <span className="flex-1" />
          <Button variant="primary" size="icon" className="h-7 w-7 rounded-lg" onClick={send} disabled={!text.trim()}>
            <ArrowUp size={14} />
          </Button>
        </div>
      </div>
    </div>
  );
}

function toParts(text: string, nodes: { id: string; label: string }[]): Part[] {
  const tokens: { re: RegExp; part: Part }[] = [
    ...Object.values(ACTORS).map((a) => ({ re: new RegExp(`@${a.name.split(" ")[0]}\\b`, "i"), part: { t: "mention", id: a.id } as Part })),
    ...nodes.map((n) => ({ re: new RegExp(`#${n.label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`), part: { t: "op", id: n.id } as Part })),
  ];
  const out: Part[] = [];
  let rest = text;
  while (rest) {
    let best: { idx: number; len: number; part: Part } | null = null;
    for (const t of tokens) {
      const m = t.re.exec(rest);
      if (m && (!best || m.index < best.idx)) best = { idx: m.index, len: m[0].length, part: t.part };
    }
    if (!best) {
      out.push({ t: "text", v: rest });
      break;
    }
    if (best.idx) out.push({ t: "text", v: rest.slice(0, best.idx) });
    out.push(best.part);
    rest = rest.slice(best.idx + best.len);
  }
  return out;
}

/* ---------- reactions ---------- */

const QUICK = ["👍", "💡", "🤔", "🎉", "🙏", "👀"];

export function Reactions({ msgId, alwaysShowAdd }: { msgId: string; alwaysShowAdd?: boolean }) {
  const r = useStore((s) => s.reactions[msgId]);
  const react = useStore((s) => s.react);
  const [open, setOpen] = useState(false);
  const entries = Object.entries(r ?? {});
  if (!entries.length && !alwaysShowAdd) return null;
  return (
    <div className="relative mt-1 flex flex-wrap items-center gap-1">
      {entries.map(([e, who]) => (
        <button
          key={e}
          onClick={() => react(msgId, e)}
          title={who.map((a) => ACTORS[a].name).join(", ")}
          className={cn(
            "flex cursor-pointer items-center gap-1 rounded-full border px-1.5 text-[12px] leading-5",
            who.includes("me") ? "border-agent/50 bg-agent-soft" : "border-line bg-surface hover:border-line-strong"
          )}
        >
          {e} <span className="text-[11px] text-ink-2">{who.length}</span>
        </button>
      ))}
      <button
        onClick={() => setOpen(!open)}
        className="grid h-5 w-6 cursor-pointer place-items-center rounded-full text-ink-3 opacity-0 group-hover:opacity-100 hover:bg-ink/[0.06] hover:text-ink"
        title="React"
      >
        <SmilePlus size={13} />
      </button>
      {open && (
        <div className="pop-in absolute top-6 left-0 z-20 flex gap-0.5 rounded-full border border-line bg-surface p-1 shadow-lg">
          {QUICK.map((e) => (
            <button
              key={e}
              onClick={() => (react(msgId, e), setOpen(false))}
              className="grid h-7 w-7 cursor-pointer place-items-center rounded-full text-[15px] hover:bg-paper"
            >
              {e}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}


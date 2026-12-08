/*
 * Workspace (formerly layout E · Channel): familiar patterns instead of invented ones:
 *   Slack       one channel per workflow, "Reply in thread" side view, "Also send to #channel"
 *   Figma       comment pins on operators + the C comment tool
 *   Claude      agent answers with a collapsible "Worked through N steps", stop, suggested prompts
 *   Google Docs agent changes are *suggestions*: one card, Accept / Reject, highlighted on the canvas
 *   Discord     member list with online status (here: + Follow)
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Eye,
  Hash,
  Lightbulb,
  Loader2,
  MessageSquare,
  MessageSquarePlus,
  MousePointer2,
  Sparkles,
  Users,
} from "lucide-react";
import { ACTORS, type Msg } from "@/mock/data";
import { now, pendingProposal, uid, useStore } from "@/store";
import { onUserMessage } from "@/sim/agent";
import { Canvas } from "@/components/Canvas";
import { Catalog, Inspector, ResultsDrawer } from "@/components/Panels";
import { AgentStatusLine, Composer, OpChip, Parts, ProposalCard, Reactions } from "@/components/chat/Chat";
import { Avatar, Kbd, cn } from "@/components/ui";

const first = (name: string) => name.split(" ")[0];

export function Workspace() {
  const thread = useStore((s) => s.thread);
  const setThread = useStore((s) => s.setThread);
  const tool = useStore((s) => s.tool);
  const setTool = useStore((s) => s.setTool);
  const catalog = useStore((s) => s.catalogOpen);
  const setCatalog = useStore((s) => s.setCatalogOpen);

  // Figma shortcuts: C = comment, V / Esc = select
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input,textarea,[contenteditable]") || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "c" || e.key === "C") setTool("comment");
      if (e.key === "v" || e.key === "V" || e.key === "Escape") setTool("select");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setTool]);

  return (
    <div className="flex min-h-0 flex-1">
      <aside className="flex w-[400px] shrink-0 flex-col border-r border-line bg-sidebar">
        {thread ? <ThreadView threadKey={thread} onBack={() => setThread(null)} /> : <ChannelView />}
      </aside>
      {catalog && <Catalog onClose={() => setCatalog(false)} />}
      <main className="flex min-w-0 flex-1 flex-col">
        <div className="relative min-h-0 flex-1">
          <Canvas
            showThreads
            commentMode={tool === "comment"}
            onComment={(m) => {
              setThread(m.anchor ? `op:${m.anchor}` : `msg:${m.id}`);
              setTool("select");
            }}
            onOpenThread={(id) => setThread(`op:${id}`)}
          >
            <SuggestionPill />
            <Inspector className="absolute top-3 right-3 z-10" />
            <CanvasToolbar />
          </Canvas>
        </div>
        <ResultsDrawer />
      </main>
    </div>
  );
}

/* ======================= channel (Slack) ======================= */

function ChannelView() {
  const messages = useStore((s) => s.messages);
  const setThread = useStore((s) => s.setThread);
  const [channel, setChannel] = useState("general");
  const scroller = useScrollToEnd(messages);

  // Which messages show in the channel: top-level ones, operator-thread roots, and replies sent "also to channel".
  const items = useMemo(() => {
    const seenAnchor = new Set<string>();
    return messages.filter((m) => {
      if (m.threadOf) return !!m.alsoToChannel;
      if (m.anchor) {
        if (m.kind !== "msg" || seenAnchor.has(m.anchor)) return false;
        seenAnchor.add(m.anchor);
        return true;
      }
      return true;
    });
  }, [messages]);

  return (
    <>
      <ChannelHeader channel={channel} setChannel={setChannel} />
      {channel === "general" ? (
        <>
          <div ref={scroller} className="min-h-0 flex-1 overflow-auto py-2">
            <div className="mb-1 flex items-center gap-3 px-4 text-[11px] font-medium text-ink-3">
              <span className="h-px flex-1 bg-line" /> Today <span className="h-px flex-1 bg-line" />
            </div>
            {items.map((m, i) => (
              <MessageItem
                key={m.id}
                m={m}
                compact={isContinuation(items[i - 1], m)}
                threadKey={m.anchor ? `op:${m.anchor}` : `msg:${m.id}`}
                onOpenThread={setThread}
              />
            ))}
            <div className="px-4">
              <AgentStatusLine chat={undefined} />
            </div>
          </div>
          <div className="px-3 pb-3">
            <SuggestedPrompts />
            <Composer placeholder="Message #general · @Texera to ask the agent" />
          </div>
        </>
      ) : (
        <div className="grid flex-1 place-items-center p-8 text-center text-[12.5px] text-ink-3">
          #{channel} is empty.
          <br />A workflow can have several channels; this one is a placeholder.
        </div>
      )}
    </>
  );
}

function ChannelHeader({ channel, setChannel }: { channel: string; setChannel: (c: string) => void }) {
  const [open, setOpen] = useState(false);
  const [members, setMembers] = useState(false);
  return (
    <div className="relative flex items-center gap-2 border-b border-line px-3 py-2">
      <button onClick={() => setOpen(!open)} className="flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-1 hover:bg-ink/[0.06]">
        <Hash size={15} className="text-ink-3" />
        <span className="text-[14px] font-semibold">{channel}</span>
        <ChevronDown size={14} className="text-ink-3" />
      </button>
      <span className="truncate text-[12px] text-ink-3">Student performance 2025</span>
      <button
        onClick={() => setMembers(!members)}
        className="ml-auto flex cursor-pointer items-center gap-1.5 rounded-md border border-line px-1.5 py-1 hover:bg-ink/[0.06]"
        title="Members"
      >
        <span className="flex -space-x-1.5">
          {["ana", "ben", "texera"].map((a) => (
            <Avatar key={a} id={a} size={18} ring />
          ))}
        </span>
        <span className="text-[12px] text-ink-2">5</span>
      </button>
      {open && (
        <div className="pop-in absolute top-11 left-3 z-30 w-56 rounded-xl border border-line bg-surface py-1 shadow-xl">
          {["general", "data-cleaning"].map((c) => (
            <button
              key={c}
              onClick={() => (setChannel(c), setOpen(false))}
              className={cn("flex w-full cursor-pointer items-center gap-2 px-3 py-1.5 text-[13px] hover:bg-paper", c === channel && "font-semibold")}
            >
              <Hash size={13} className="text-ink-3" /> {c}
              {c === channel && <Check size={13} className="ml-auto text-agent" />}
            </button>
          ))}
          <div className="my-1 h-px bg-line" />
          <button className="flex w-full cursor-pointer items-center gap-2 px-3 py-1.5 text-[13px] text-ink-2 hover:bg-paper">+ New channel</button>
        </div>
      )}
      {members && <MemberList onClose={() => setMembers(false)} />}
    </div>
  );
}

/** Discord-style member list, plus Follow (Figma). */
function MemberList({ onClose }: { onClose: () => void }) {
  const follow = useStore((s) => s.follow);
  const setFollow = useStore((s) => s.setFollow);
  const agent = useStore((s) => s.agent);
  const section = (title: string, ids: string[]) => (
    <>
      <div className="px-3 pt-2 pb-1 text-[10.5px] font-semibold tracking-wide text-ink-3 uppercase">{title}</div>
      {ids.map((id) => {
        const status =
          id === "me"
            ? "you"
            : id === "texera"
              ? agent.status === "idle"
                ? "ready"
                : agent.status
              : id === "tutor"
                ? "ready"
                : id === "ana"
                  ? "on the canvas"
                  : "on the canvas";
        return (
          <div key={id} className="group flex items-center gap-2 px-3 py-1.5 hover:bg-paper">
            <span className="relative">
              <Avatar id={id} size={24} />
              <span className="absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full border-2 border-surface bg-ok" />
            </span>
            <span className="text-[13px] font-medium">{ACTORS[id].name}</span>
            <span className="text-[11.5px] text-ink-3">{status}</span>
            {id !== "me" && id !== "tutor" && (
              <button
                onClick={() => (setFollow(follow === id ? null : id), onClose())}
                className={cn(
                  "ml-auto flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px]",
                  follow === id ? "bg-agent text-on-accent" : "text-ink-3 opacity-0 group-hover:opacity-100 hover:text-ink"
                )}
              >
                <Eye size={11} /> {follow === id ? "Following" : "Follow"}
              </button>
            )}
          </div>
        );
      })}
    </>
  );
  return (
    <div className="pop-in absolute top-11 right-3 z-30 w-72 rounded-xl border border-line bg-surface py-1 shadow-xl">
      <div className="flex items-center gap-2 px-3 py-1.5 text-[12.5px] font-semibold">
        <Users size={14} /> Members
      </div>
      {section("People · 3", ["me", "ana", "ben"])}
      {section("Agents · 2", ["texera", "tutor"])}
    </div>
  );
}

/* ======================= thread (Slack) ======================= */

function ThreadView({ threadKey, onBack }: { threadKey: string; onBack: () => void }) {
  const [kind, id] = threadKey.split(/:(.*)/s) as ["op" | "msg", string];
  const messages = useStore((s) => s.messages);
  const [alsoChannel, setAlsoChannel] = useState(false);
  const { root, replies } = useMemo(() => {
    if (kind === "op") {
      const all = messages.filter((m) => m.anchor === id);
      const r = all.find((m) => m.kind === "msg");
      return { root: r, replies: all.filter((m) => m !== r) };
    }
    return { root: messages.find((m) => m.id === id), replies: messages.filter((m) => m.threadOf === id) };
  }, [messages, kind, id]);
  const scroller = useScrollToEnd(replies);

  return (
    <>
      <div className="flex items-center gap-2 border-b border-line px-2 py-2">
        <button onClick={onBack} className="grid h-7 w-7 cursor-pointer place-items-center rounded-md hover:bg-ink/[0.06]" title="Back to #general">
          <ArrowLeft size={15} />
        </button>
        <span className="text-[14px] font-semibold">Thread</span>
        <span className="flex items-center gap-1 truncate text-[12px] text-ink-3">
          {kind === "op" ? (
            <>
              on <OpChip id={id} />
            </>
          ) : (
            <>in #general</>
          )}
        </span>
      </div>
      <div ref={scroller} className="min-h-0 flex-1 overflow-auto py-2">
        {root ? (
          <MessageItem m={root} />
        ) : (
          <div className="px-4 py-6 text-center text-[12.5px] text-ink-3">No messages yet. Start the conversation below.</div>
        )}
        {replies.length > 0 && (
          <div className="my-2 flex items-center gap-3 px-4 text-[11px] font-medium text-ink-3">
            {replies.length} {replies.length === 1 ? "reply" : "replies"} <span className="h-px flex-1 bg-line" />
          </div>
        )}
        {replies.map((m, i) => (
          <MessageItem key={m.id} m={m} compact={isContinuation(replies[i - 1], m)} />
        ))}
        <div className="px-4">
          <AgentStatusLine chat={kind === "op" ? id : undefined} />
        </div>
      </div>
      <div className="px-3 pb-3">
        <Composer
          anchor={kind === "op" ? id : undefined}
          threadOf={kind === "msg" ? id : undefined}
          alsoToChannel={alsoChannel}
          placeholder="Reply… @Texera to ask the agent"
          autoFocus
        />
        <label className="mt-1.5 flex cursor-pointer items-center gap-1.5 px-1 text-[11.5px] text-ink-3">
          <input type="checkbox" checked={alsoChannel} onChange={(e) => setAlsoChannel(e.target.checked)} className="accent-[var(--tx-accent)]" />
          Also send to #general
        </label>
      </div>
    </>
  );
}

/* ======================= message row ======================= */

function isContinuation(prev: Msg | undefined, m: Msg) {
  return !!prev && prev.author === m.author && prev.kind !== "event" && m.kind !== "event" && m.kind !== "proposal" && prev.kind !== "proposal";
}

function MessageItem({
  m,
  compact,
  threadKey,
  onOpenThread,
}: {
  m: Msg;
  compact?: boolean;
  threadKey?: string;
  onOpenThread?: (k: string) => void;
}) {
  const setHover = useStore((s) => s.setHover);
  const a = ACTORS[m.author];

  if (m.kind === "event") {
    return (
      <div
        onMouseEnter={() => m.ops && setHover(m.ops)}
        onMouseLeave={() => setHover([])}
        className="flex items-center gap-2 px-4 py-1 text-[12px] text-ink-3 hover:bg-ink/[0.03]"
      >
        <span className="grid w-8 place-items-center">
          <Avatar id={m.author} size={16} />
        </span>
        <span className="min-w-0">
          <span className="font-medium text-ink-2">{first(a.name)}</span> <Parts parts={m.parts} />
        </span>
        <span className="ml-auto shrink-0 font-mono text-[10.5px]">{m.at}</span>
      </div>
    );
  }

  if (m.kind === "proposal" && m.proposalId) {
    return (
      <div id={`sugg-${m.proposalId}`} className="py-1.5 pr-3 pl-14">
        <ProposalCard id={m.proposalId} />
      </div>
    );
  }

  return (
    <div className={cn("group relative flex gap-2.5 px-4 hover:bg-ink/[0.03]", compact ? "py-0.5" : "pt-2 pb-1")}>
      <div className="w-8 shrink-0">
        {compact ? (
          <span className="block pt-0.5 text-right font-mono text-[9.5px] text-ink-3 opacity-0 group-hover:opacity-100">{m.at}</span>
        ) : (
          <Avatar id={m.author} size={32} />
        )}
      </div>
      <div className="min-w-0 flex-1">
        {!compact && (
          <div className="flex items-baseline gap-1.5">
            <span className="text-[13.5px] font-semibold">{a.name}</span>
            {a.kind === "agent" && <span className="rounded bg-agent-soft px-1 text-[10px] font-medium text-agent">agent</span>}
            <span className="font-mono text-[10.5px] text-ink-3">{m.at}</span>
          </div>
        )}
        {!compact && m.anchor && threadKey && (
          <div className="flex items-center gap-1 text-[11px] text-ink-3">
            <MessageSquare size={11} /> commented on <OpChip id={m.anchor} />
          </div>
        )}
        {m.threadOf && m.alsoToChannel && threadKey && <div className="text-[11px] text-ink-3">replied to a thread</div>}
        {m.about && m.about.length > 0 && (
          <div className="text-[11px] text-ink-3">about {m.about.map((id) => <OpChip key={id} id={id} />)}</div>
        )}
        {m.kind === "work" ? (
          <AgentSteps m={m} />
        ) : (
          <div className="text-[13.5px] leading-relaxed text-ink">
            <Parts parts={m.parts} streaming={m.streaming} />
          </div>
        )}
        <Reactions msgId={m.id} />
        {threadKey && onOpenThread && <ThreadSummary m={m} threadKey={threadKey} onOpen={onOpenThread} />}
      </div>
      {/* hover toolbar (Slack) */}
      {m.kind === "msg" && (
        <div className="absolute -top-3 right-3 hidden items-center rounded-lg border border-line bg-surface shadow-sm group-hover:flex">
          <QuickReact msgId={m.id} />
          {threadKey && onOpenThread && (
            <button
              onClick={() => onOpenThread(threadKey)}
              title="Reply in thread"
              className="grid h-7 w-7 cursor-pointer place-items-center rounded-lg text-ink-2 hover:bg-paper hover:text-ink"
            >
              <MessageSquare size={14} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function QuickReact({ msgId }: { msgId: string }) {
  const react = useStore((s) => s.react);
  return (
    <>
      {["👍", "💡", "👀"].map((e) => (
        <button key={e} onClick={() => react(msgId, e)} className="grid h-7 w-7 cursor-pointer place-items-center rounded-lg text-[13px] hover:bg-paper">
          {e}
        </button>
      ))}
    </>
  );
}

/** Slack's "3 replies · Last reply 09:22" under a thread root. */
function ThreadSummary({ m, threadKey, onOpen }: { m: Msg; threadKey: string; onOpen: (k: string) => void }) {
  const replies = useStore(
    useShallow((s) =>
      m.anchor ? s.messages.filter((x) => x.anchor === m.anchor && x.id !== m.id) : s.messages.filter((x) => x.threadOf === m.id)
    )
  );
  if (!replies.length) return null;
  const people = [...new Set(replies.map((r) => r.author))].slice(0, 3);
  return (
    <button
      onClick={() => onOpen(threadKey)}
      className="mt-1 -ml-1 flex cursor-pointer items-center gap-2 rounded-md border border-transparent px-1 py-0.5 hover:border-line hover:bg-surface"
    >
      <span className="flex -space-x-1">
        {people.map((p) => (
          <Avatar key={p} id={p} size={18} ring />
        ))}
      </span>
      <span className="text-[12px] font-semibold text-agent">
        {replies.length} {replies.length === 1 ? "reply" : "replies"}
      </span>
      <span className="text-[11.5px] text-ink-3">Last reply {replies[replies.length - 1].at}</span>
      <ChevronRight size={13} className="text-ink-3" />
    </button>
  );
}

/** Claude-style: the agent's tool use is a collapsible line, expanded only while it works. */
function AgentSteps({ m }: { m: Msg }) {
  const steps = m.steps ?? [];
  const done = steps.filter((s) => s.state === "done").length;
  const working = done < steps.length;
  const [open, setOpen] = useState(false);
  const setHover = useStore((s) => s.setHover);
  const current = steps.find((s) => s.state === "doing");
  const expanded = open || working;
  return (
    <div className="my-0.5">
      <button
        onClick={() => setOpen(!open)}
        className="flex cursor-pointer items-center gap-1.5 rounded-md py-0.5 text-[12.5px] text-ink-2 hover:text-ink"
      >
        {working ? <Loader2 size={13} className="animate-spin text-agent" /> : <Sparkles size={13} className="text-agent" />}
        {working ? (
          <span>
            Working… <span className="text-ink-3">{current?.label}</span>
          </span>
        ) : (
          <span>Worked through {steps.length} steps</span>
        )}
        <ChevronRight size={13} className={cn("text-ink-3 transition", expanded && "rotate-90")} />
      </button>
      {expanded && (
        <ol className="mt-1 ml-1.5 space-y-0.5 border-l border-line pl-3">
          {steps.map((st, i) => (
            <li
              key={i}
              onMouseEnter={() => st.op && setHover([st.op])}
              onMouseLeave={() => setHover([])}
              className={cn("flex items-center gap-1.5 text-[12px]", st.state === "todo" ? "text-ink-3" : "text-ink-2")}
            >
              {st.state === "done" ? (
                <Check size={12} className="text-ok" />
              ) : st.state === "doing" ? (
                <Loader2 size={12} className="animate-spin text-agent" />
              ) : (
                <span className="h-3 w-3 rounded-full border border-line-strong" />
              )}
              {st.label} {st.op && <OpChip id={st.op} />}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/* ======================= agent affordances ======================= */

/** ChatGPT-style starter prompts, aware of the canvas selection. */
function SuggestedPrompts() {
  const selection = useStore((s) => s.selection);
  const label = useStore((s) => s.nodes.find((n) => n.id === s.selection[0])?.label);
  const agentBusy = useStore((s) => s.agent.status !== "idle");
  const push = useStore((s) => s.pushMessage);
  const prompts = selection.length
    ? [`Explain what ${label} does`, `Why does ${label} output this many rows?`, `Suggest a cleaner way to do this`]
    : ["Explain this workflow", "What should we check next?", "Suggest a chart for the results"];
  const ask = (text: string) => {
    const msg: Msg = {
      id: uid("m"),
      kind: "msg",
      author: "me",
      at: now(),
      parts: [{ t: "mention", id: "texera" }, { t: "text", v: " " + text }],
      about: selection.length ? selection : undefined,
    };
    push(msg);
    void onUserMessage(msg);
  };
  if (agentBusy) return null;
  return (
    <div className="mb-2 flex flex-wrap gap-1.5">
      {prompts.map((p) => (
        <button
          key={p}
          onClick={() => ask(p)}
          className="flex cursor-pointer items-center gap-1 rounded-full border border-line bg-surface px-2.5 py-1 text-[12px] text-ink-2 hover:border-agent hover:text-ink"
        >
          <Sparkles size={11} className="text-agent" /> {p}
        </button>
      ))}
    </div>
  );
}

/** Google Docs-style "Suggesting" indicator on the canvas; the decision lives on the card in the chat. */
function SuggestionPill() {
  const p = useStore(pendingProposal);
  const setThread = useStore((s) => s.setThread);
  if (!p) return null;
  const msg = useStore.getState().messages.find((m) => m.proposalId === p.id);
  const review = () => {
    setThread(msg?.anchor ? `op:${msg.anchor}` : msg?.threadOf ? `msg:${msg.threadOf}` : null);
    setTimeout(() => document.getElementById(`sugg-${p.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 50);
  };
  return (
    <div className="pop-in absolute top-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2 rounded-full border border-agent/40 bg-surface py-1 pr-1 pl-3 text-[12.5px] shadow-md">
      <span className="h-2 w-2 rounded-full bg-agent" />
      <span className="font-medium">Suggesting</span>
      <span className="text-ink-3">· {ACTORS[p.by].name} suggests {p.changes.length} changes</span>
      <button onClick={review} className="cursor-pointer rounded-full bg-agent px-2.5 py-0.5 font-medium text-on-accent hover:opacity-90">
        Review
      </button>
    </div>
  );
}

/** Figma-style tool bar: Select (V), Comment (C), explanations. */
function CanvasToolbar() {
  const tool = useStore((s) => s.tool);
  const setTool = useStore((s) => s.setTool);
  const explain = useStore((s) => s.explain);
  const toggleExplain = useStore((s) => s.toggleExplain);
  const btn = (active: boolean) =>
    cn("flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-[12px] text-ink-2 hover:bg-paper", active && "bg-agent text-on-accent hover:bg-agent");
  return (
    <div className="absolute bottom-4 left-1/2 z-10 flex -translate-x-1/2 items-center gap-0.5 rounded-xl border border-line bg-surface p-1 shadow-lg">
      <button className={btn(tool === "select")} onClick={() => setTool("select")} title="Select (V)">
        <MousePointer2 size={14} /> <Kbd>V</Kbd>
      </button>
      <button className={btn(tool === "comment")} onClick={() => setTool("comment")} title="Comment (C)">
        <MessageSquarePlus size={14} /> <Kbd>C</Kbd>
      </button>
      <span className="mx-1 h-5 w-px bg-line" />
      <button className={btn(explain)} onClick={toggleExplain} title="Show why each operator exists">
        <Lightbulb size={14} /> Explanations
      </button>
      {tool === "comment" && <span className="px-2 text-[11.5px] text-ink-3">Click an operator or the canvas to comment · Esc to cancel</span>}
    </div>
  );
}

function useScrollToEnd(dep: unknown) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.scrollTo({ top: ref.current.scrollHeight });
  }, [dep]);
  return ref;
}

import { create } from "zustand";
import {
  INITIAL_LINKS,
  INITIAL_MESSAGES,
  INITIAL_NODES,
  cannedProposals,
  type Link,
  type Msg,
  type OpNode,
  type Part,
  type Proposal,
} from "@/mock/data";

export type ThemePref = "light" | "dark" | "system";
export type AgentStatus = "idle" | "thinking" | "reading" | "editing";

type State = {
  nodes: OpNode[];
  links: Link[];
  messages: Msg[];
  proposals: Proposal[];
  queue: Proposal[]; // canned proposals not handed out yet
  selection: string[];
  hover: string[];
  explain: boolean;
  resultsOpen: boolean;
  agent: { status: AgentStatus; focus?: string; chat?: string };
  remoteCursors: Record<string, { x: number; y: number }>;
  running: boolean;
  theme: ThemePref;
  catalogOpen: boolean;
  thread: string | null; // open thread key, "op:<operatorId>" or "msg:<rootId>"
  setThread: (t: string | null) => void;
  tool: "select" | "comment";
  setTool: (t: "select" | "comment") => void;
  setCatalogOpen: (v: boolean) => void;
  g2: boolean;
  setG2: (v: boolean) => void;
  reactions: Record<string, Record<string, string[]>>; // messageId -> emoji -> actor ids
  votes: Record<string, string[]>; // proposalId -> actors who approved
  follow: string | null; // actor whose view we follow

  setTheme: (t: ThemePref) => void;
  react: (msgId: string, emoji: string, actor?: string) => void;
  vote: (proposalId: string, actor: string) => void;
  setFollow: (a: string | null) => void;
  setSelection: (ids: string[]) => void;
  setHover: (ids: string[]) => void;
  toggleExplain: () => void;
  setResultsOpen: (v: boolean) => void;
  moveNode: (id: string, x: number, y: number) => void;
  setProp: (id: string, key: string, value: string) => void;
  addNode: (type: string, label: string) => void;
  pushMessage: (m: Msg) => void;
  patchMessage: (id: string, patch: Partial<Msg>) => void;
  setAgent: (a: State["agent"]) => void;
  setCursor: (actor: string, p: { x: number; y: number } | null) => void;
  nextProposal: () => Proposal | undefined;
  addProposal: (p: Proposal) => void;
  decideProposal: (id: string, accept: boolean) => void;
  setRunning: (v: boolean) => void;
  patchNode: (id: string, patch: Partial<OpNode>) => void;
};

let seq = 100;
export const uid = (p = "id") => `${p}-${++seq}`;
export const now = () =>
  new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });

export const useStore = create<State>((set, get) => ({
  nodes: INITIAL_NODES,
  links: INITIAL_LINKS,
  messages: INITIAL_MESSAGES,
  proposals: [],
  queue: cannedProposals(),
  selection: [],
  hover: [],
  explain: new URLSearchParams(location.search).has("explain"),
  resultsOpen: false,
  agent: { status: "idle" },
  remoteCursors: {},
  running: false,
  theme: (localStorage.getItem("tx2.theme") as ThemePref) || "dark",
  catalogOpen: false,
  thread: null,
  setThread: (thread) => set({ thread }),
  tool: "select",
  setTool: (tool) => set({ tool }),
  setCatalogOpen: (catalogOpen) => set({ catalogOpen }),
  g2: localStorage.getItem("tx2.g2") !== "0",
  setG2: (g2) => {
    localStorage.setItem("tx2.g2", g2 ? "1" : "0");
    set({ g2 });
  },
  reactions: { m2: { "👍": ["ben"] }, m6: { "🙏": ["ben"], "💡": ["ana"] } },
  votes: {},
  follow: null,

  setTheme: (theme) => {
    localStorage.setItem("tx2.theme", theme);
    set({ theme });
  },
  react: (msgId, emoji, actor = "me") =>
    set((s) => {
      const forMsg = { ...(s.reactions[msgId] ?? {}) };
      const who = forMsg[emoji] ?? [];
      forMsg[emoji] = who.includes(actor) ? who.filter((a) => a !== actor) : [...who, actor];
      if (!forMsg[emoji].length) delete forMsg[emoji];
      return { reactions: { ...s.reactions, [msgId]: forMsg } };
    }),
  vote: (proposalId, actor) =>
    set((s) => {
      const v = s.votes[proposalId] ?? [];
      return { votes: { ...s.votes, [proposalId]: v.includes(actor) ? v.filter((a) => a !== actor) : [...v, actor] } };
    }),
  setFollow: (follow) => set({ follow }),

  setSelection: (selection) => {
    const cur = get().selection;
    if (cur.length === selection.length && cur.every((x, i) => x === selection[i])) return;
    set({ selection });
  },
  setHover: (hover) => set({ hover }),
  toggleExplain: () => set((s) => ({ explain: !s.explain })),
  setResultsOpen: (resultsOpen) => set({ resultsOpen }),
  moveNode: (id, x, y) => set((s) => ({ nodes: s.nodes.map((n) => (n.id === id ? { ...n, x, y } : n)) })),
  setProp: (id, key, value) =>
    set((s) => ({
      nodes: s.nodes.map((n) => (n.id === id ? { ...n, props: { ...n.props, [key]: value } } : n)),
    })),
  addNode: (type, label) =>
    set((s) => {
      const id = uid(type);
      const maxX = Math.max(...s.nodes.map((n) => n.x));
      return {
        nodes: [...s.nodes, { id, type, label, x: maxX - 140, y: 420, props: {}, annotations: [] }],
        selection: [id],
        messages: [
          ...s.messages,
          { id: uid("m"), kind: "event", author: "me", at: now(), parts: [{ t: "text", v: "added " }, { t: "op", id }], ops: [id] },
        ],
      };
    }),
  pushMessage: (m) => set((s) => ({ messages: [...s.messages, m] })),
  patchMessage: (id, patch) =>
    set((s) => ({ messages: s.messages.map((m) => (m.id === id ? { ...m, ...patch } : m)) })),
  setAgent: (agent) => set({ agent }),
  setCursor: (actor, p) =>
    set((s) => {
      const c = { ...s.remoteCursors };
      if (p) c[actor] = p;
      else delete c[actor];
      return { remoteCursors: c };
    }),
  nextProposal: () => {
    const [head, ...rest] = get().queue;
    set({ queue: rest });
    return head;
  },
  addProposal: (p) => set((s) => ({ proposals: [...s.proposals, p] })),
  decideProposal: (id, accept) =>
    set((s) => {
      const p = s.proposals.find((x) => x.id === id);
      if (!p || p.status !== "pending") return {};
      const proposals = s.proposals.map((x) => (x.id === id ? { ...x, status: accept ? "accepted" : "rejected" } as Proposal : x));
      const ev: Msg = {
        id: uid("m"),
        kind: "event",
        author: "me",
        at: now(),
        parts: [{ t: "text", v: `${accept ? "accepted" : "rejected"} Texera's proposal: ${p.summary}` }],
        ops: p.changes.map((c) => (c.kind === "add" ? c.node.id : c.nodeId)),
      };
      if (!accept) return { proposals, messages: [...s.messages, ev] };
      let nodes = s.nodes;
      for (const c of p.changes) {
        const ann = { id: uid("an"), by: p.by, text: c.rationale, proposalId: p.id };
        if (c.kind === "add") nodes = [...nodes, { ...c.node, annotations: [ann] }];
        else
          nodes = nodes.map((n) =>
            n.id === c.nodeId ? { ...n, props: { ...n.props, ...c.props }, annotations: [...n.annotations, ann] } : n
          );
      }
      const links = [...s.links.filter((l) => !p.linksRemove.includes(l.id)), ...p.linksAdd];
      return { proposals, nodes, links, messages: [...s.messages, ev] };
    }),
  setRunning: (running) => set({ running }),
  patchNode: (id, patch) => set((s) => ({ nodes: s.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) })),
}));

export const pendingProposal = (s: State) => s.proposals.find((p) => p.status === "pending");
export const lockedBy = (s: State, id: string) => {
  const p = pendingProposal(s);
  return p && p.locks.includes(id) ? p.by : undefined;
};

export function textOf(parts: Part[]) {
  return parts.map((p) => (p.t === "text" ? p.v : "")).join("");
}

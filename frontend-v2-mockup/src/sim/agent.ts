// Scripted stand-ins for the backend: the agent, collaborator cursors, and runs.
import { ACTORS, type Msg, type Part } from "@/mock/data";
import { now, textOf, uid, useStore } from "@/store";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const S = () => useStore.getState();

function nodePos(id: string) {
  const n = S().nodes.find((x) => x.id === id);
  return n ? { x: n.x + 40, y: n.y + 40 } : { x: 400, y: 200 };
}

async function moveAgentTo(id: string, status: "reading" | "editing") {
  S().setAgent({ ...S().agent, status, focus: id });
  S().setCursor("texera", nodePos(id));
  await sleep(900);
}

async function streamReply(ctx: { anchor?: string; threadOf?: string }, parts: Part[], extra: Partial<Msg> = {}) {
  const id = uid("m");
  const full = textOf(parts);
  const lead = parts.filter((p) => p.t !== "text");
  S().pushMessage({ id, kind: "msg", author: "texera", at: now(), ...ctx, parts: [...lead, { t: "text", v: "" }], streaming: true, ...extra });
  for (let i = 0; i <= full.length; i += 6) {
    S().patchMessage(id, { parts: [...lead, { t: "text", v: full.slice(0, i) }] });
    await sleep(22);
  }
  S().patchMessage(id, { parts, streaming: false });
  return id;
}

const CHANGE_WORDS = /\b(add|drop|remove|sort|change|fix|clean|make|keep|insert|replace|plot|chart|create)\b/i;

export async function onUserMessage(msg: Msg) {
  const mentioned = msg.parts.find((p) => p.t === "mention" && ACTORS[p.id]?.kind === "agent");
  if (!mentioned || mentioned.t !== "mention") return;
  if (S().agent.status !== "idle") return;
  const text = textOf(msg.parts);
  const about = msg.about?.length ? msg.about : msg.anchor ? [msg.anchor] : [];

  S().setAgent({ status: "thinking", chat: msg.anchor });
  await sleep(700);

  const wantsChange = CHANGE_WORDS.test(text) && mentioned.id === "texera";
  const pending = S().proposals.some((p) => p.status === "pending");
  const reads = about.length ? about : ["csv-1", "filter-1"];

  if (wantsChange && !pending && S().queue.length) {
    const p = S().nextProposal()!;
    // The agent narrates its plan as a live checklist the team can watch (and hover to see on the canvas).
    const touched = p.changes.map((c) => (c.kind === "add" ? p.linksAdd[0]?.source ?? "agg-1" : c.nodeId));
    const steps: NonNullable<Msg["steps"]> = [
      ...reads.map((op) => ({ label: "Read", op, state: "todo" as const })),
      ...p.changes.map((c, i) => ({ label: c.kind === "add" ? "Draft new step after" : "Draft change to", op: touched[i], state: "todo" as const })),
      { label: "Check the workflow still compiles", state: "todo" as const },
    ];
    const workId = uid("m");
    S().pushMessage({ id: workId, kind: "work", author: "texera", at: now(), parts: [], anchor: msg.anchor, threadOf: msg.threadOf, steps });
    const setStep = (i: number, state: "doing" | "done") => {
      const cur = S().messages.find((m) => m.id === workId)?.steps ?? steps;
      S().patchMessage(workId, { steps: cur.map((st, j) => (j === i ? { ...st, state } : st)) });
    };
    let i = 0;
    for (const id of reads) {
      setStep(i, "doing");
      await moveAgentTo(id, "reading");
      setStep(i++, "done");
    }
    for (const id of touched) {
      setStep(i, "doing");
      await moveAgentTo(id, "editing");
      setStep(i++, "done");
    }
    setStep(i, "doing");
    await sleep(600);
    setStep(i, "done");
    S().addProposal(p);
    await streamReply({ anchor: msg.anchor, threadOf: msg.threadOf }, [
      {
        t: "text",
        v: `I made a suggestion with ${p.changes.length} change${p.changes.length > 1 ? "s" : ""}. It's highlighted on the canvas, and nothing changes until someone accepts it. I explained each step on the operators it touches.`,
      },
    ]);
    S().pushMessage({ id: uid("m"), kind: "proposal", author: "texera", at: now(), parts: [], proposalId: p.id, anchor: msg.anchor, threadOf: msg.threadOf });
    finish();
    void teammatesReact(p.id);
    return;
  }

  for (const id of reads) await moveAgentTo(id, "reading");

  const target = about[0];
  const name = target ? S().nodes.find((n) => n.id === target)?.label : undefined;
  const reply: Part[] =
    mentioned.id === "tutor"
      ? [
          {
            t: "text",
            v: "Good question to stop on. A filter is a yes/no test applied to each row. Rows where the test is unknown, like an empty attendance value, count as 'no'. That's a common surprise in real data. Try selecting the Filter and opening its results to see which rows disappear.",
          },
        ]
      : target
        ? [
            { t: "op", id: target },
            {
              t: "text",
              v: ` (${name}) currently receives ${S().nodes.find((n) => n.id === target)?.rows?.in ?? "?"} rows and outputs ${S().nodes.find((n) => n.id === target)?.rows?.out ?? "?"}. ${wantsChange && pending ? "There's already a pending proposal, so I'll wait until it's accepted or rejected before proposing more changes." : "Ask me to change it and I'll prepare a proposal you can preview on the canvas."}`,
            },
          ]
        : [
            {
              t: "text",
              v: wantsChange && pending
                ? "There's already a pending proposal on this workflow. Accept or reject it first, then I'll prepare the next one."
                : "The workflow reads students_2025.csv, keeps students with at least 60% attendance, averages final scores per major and charts them. The weak spot is the attendance filter: it silently drops students with no attendance recorded.",
            },
          ];
  await streamReply({ anchor: msg.anchor, threadOf: msg.threadOf }, reply);
  finish();
}

function finish() {
  S().setAgent({ status: "idle" });
  S().setCursor("texera", null);
}

/** Collaborators idling on the canvas so the presence UI has something to show. */
export function startPresenceSim() {
  let t = 0;
  const id = setInterval(() => {
    t += 1;
    const agg = nodePos("agg-1");
    S().setCursor("ana", { x: agg.x + 30 * Math.cos(t / 6), y: agg.y + 90 + 20 * Math.sin(t / 4) });
    const f = nodePos("filter-1");
    S().setCursor("ben", { x: f.x - 10 + 12 * Math.sin(t / 5), y: f.y + 110 + 8 * Math.cos(t / 3) });
  }, 220);
  return () => clearInterval(id);
}

export async function simulateRun() {
  if (S().running) return;
  S().setRunning(true);
  const order = topo();
  for (const id of order) S().patchNode(id, { status: "idle" });
  for (const id of order) {
    S().patchNode(id, { status: "running" });
    await sleep(650);
    const n = S().nodes.find((x) => x.id === id)!;
    const inRows = S()
      .links.filter((l) => l.target === id)
      .map((l) => S().nodes.find((x) => x.id === l.source)?.rows?.out ?? 0)
      .reduce((a, b) => a + b, 0);
    const out = n.type === "csv" ? 1204 : n.type === "filter" ? (n.props.condition?.includes("NULL") ? 992 : 861) : n.type === "aggregate" ? 9 : inRows;
    S().patchNode(id, { status: "done", rows: { in: inRows, out } });
  }
  S().setRunning(false);
}

function topo() {
  const { nodes, links } = S();
  const indeg = new Map(nodes.map((n) => [n.id, 0]));
  links.forEach((l) => indeg.set(l.target, (indeg.get(l.target) ?? 0) + 1));
  const q = nodes.filter((n) => !indeg.get(n.id)).map((n) => n.id);
  const out: string[] = [];
  while (q.length) {
    const id = q.shift()!;
    out.push(id);
    links.filter((l) => l.source === id).forEach((l) => {
      indeg.set(l.target, indeg.get(l.target)! - 1);
      if (!indeg.get(l.target)) q.push(l.target);
    });
  }
  return out;
}

/** Teammates weigh in on a proposal, so decisions feel shared rather than a single click. */
async function teammatesReact(proposalId: string) {
  await sleep(1800);
  await sleep(1600);
  S().vote(proposalId, "ana");
  S().pushMessage({
    id: uid("m"),
    kind: "msg",
    author: "ana",
    at: now(),
    parts: [{ t: "text", v: "Makes sense to me. Keeping the transfer students was the point Ben raised 👍" }],
  });
}


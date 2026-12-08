import {
  AutonomySettingsSchema,
  layoutAddedOperators,
  DEFAULT_AUTONOMY,
  GROUP_ORIGIN,
  LOCK_TTL_SECONDS,
  workflowTopic,
  baseRevisions as computeBaseRevisions,
  checkStale,
  collabRoomName,
  entityJson,
  hashString,
  inverseCommands,
  touchedEntities,
  type Annotation,
  type AutonomySettings,
  type Command,
  type Lock,
  type Proposal,
  type ServerFrame,
  type SessionUser,
  type WorkflowAgentState,
  type WorkflowContent,
} from "@texera-v2/protocol";
import type { ChangeStore } from "../ledger/store";
import type { CollabState } from "../collab/server";
import type { EventHub } from "../events/hub";
import type { TexeraAccessClient, TexeraClient } from "../texera/client";
import { TexeraError } from "../texera/client";
import { logger } from "../logger";
import type { ProposalChatPort } from "../chat/system";
import type { DraftBoard, DraftInput, LockResult, ProposalPort, TurnHolder } from "./port";
import type { NewAnnotation, ProposalRecord, ProposalRepo, LockHolder } from "./repo";
import type { WorkflowWriter, WriteResult } from "./writer";

/** Turn locks expire on their own if the turn never finishes (the runner also releases them). */
export const TURN_LOCK_TTL_SECONDS = 10 * 60;

/** An error the HTTP layer maps to a status code. `body` is merged into the JSON error. */
export class ProposalError extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 409 | 502,
    message: string,
    readonly body: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "ProposalError";
  }
}

export interface ProposalServiceDeps {
  repo: ProposalRepo;
  writer: WorkflowWriter;
  chat: ProposalChatPort;
  hub: EventHub;
  texera: Pick<TexeraClient, "getWorkflow"> & Pick<TexeraAccessClient, "getOwnerName">;
  /** Live room state: the latest content of a loaded room is preferred over Texera's copy. */
  collabState: Pick<CollabState, "rooms">;
  ledger: Pick<ChangeStore, "latestByEntity">;
  /** Live drafts of running turns (WorkflowAgentState.drafts). Absent → no live drafts are reported. */
  drafts?: Pick<DraftBoard, "list">;
  now?: () => Date;
}

export interface AcceptResult {
  proposal: Proposal;
  warnings: string[];
}

export interface ProposalService extends ProposalPort {
  state(user: SessionUser, token: string, wid: number): Promise<WorkflowAgentState>;
  accept(user: SessionUser, token: string, proposalId: string): Promise<AcceptResult>;
  reject(user: SessionUser, token: string, proposalId: string): Promise<Proposal>;
  revert(user: SessionUser, token: string, proposalId: string): Promise<Proposal>;
  keep(user: SessionUser, token: string, proposalId: string): Promise<Proposal>;
  breakLock(user: SessionUser, token: string, wid: number, operatorId: string): Promise<void>;
  resolveAnnotation(user: SessionUser, token: string, annotationId: string): Promise<Annotation>;
  updateSettings(
    user: SessionUser,
    token: string,
    wid: number,
    partial: Partial<AutonomySettings>,
  ): Promise<AutonomySettings>;
  /** Called after a batch of user edits was recorded: pending proposals that conflict become stale. */
  onUserChanges(wid: number, user: SessionUser, before: WorkflowContent, after: WorkflowContent): Promise<void>;
  /** Makes pending proposals whose locks expired stale ("expired"). Run periodically. */
  sweepExpired(): Promise<void>;
  /** Marks every pending proposal of the workflow stale (e.g. a version was restored). Returns how many. */
  staleAllPending(wid: number, user: SessionUser, reason: string): Promise<number>;
  /**
   * Runs `work` in the workflow's decision queue, so it never interleaves with accept, reject, revert or keep. The
   * callback gets the unserialized staleAllPending (calling the public one inside would deadlock).
   */
  runExclusive<T>(
    wid: number,
    work: (locked: {
      staleAllPending: (wid: number, user: SessionUser, reason: string) => Promise<number>;
    }) => Promise<T>,
  ): Promise<T>;
}

const writesOf = (t: ReturnType<typeof touchedEntities>) => [...t.added, ...t.modified, ...t.removed];

function toDto(p: ProposalRecord): Proposal {
  return {
    id: p.id,
    wid: p.wid,
    chatId: p.chatId,
    messageId: p.messageId,
    turnId: p.turnId,
    agent: p.agent,
    requestedBy: p.requestedBy,
    title: p.title,
    commands: p.commands,
    baseRevisions: p.baseRevisions,
    status: p.status,
    mode: p.mode,
    conflicts: p.conflicts,
    decidedBy: p.decidedBy,
    decidedAt: p.decidedAt,
    createdAt: p.createdAt,
    number: p.number,
    origin: p.origin,
  };
}

export function createProposalService(deps: ProposalServiceDeps): ProposalService {
  const { repo, writer, chat, hub, texera, collabState, ledger, drafts } = deps;
  const now = deps.now ?? (() => new Date());
  const ttl = (seconds: number) => new Date(now().getTime() + seconds * 1000);

  /* ------------------------------------------------------------ helpers ------------------------------------------------------------ */

  const publishWorkflow = (wid: number, frame: ServerFrame) => hub.publish(workflowTopic(wid), frame);

  function publishProposal(type: "proposal.created" | "proposal.updated", p: ProposalRecord) {
    publishWorkflow(p.wid, { type, topic: workflowTopic(p.wid), proposal: toDto(p) });
  }

  function publishLockReleased(wid: number, operatorIds: string[]) {
    for (const operatorId of operatorIds) {
      publishWorkflow(wid, { type: "lock.released", topic: workflowTopic(wid), wid, operatorId });
    }
  }

  function publishLocksAcquired(locks: Lock[]) {
    for (const lock of locks) {
      publishWorkflow(lock.wid, { type: "lock.acquired", topic: workflowTopic(lock.wid), lock });
    }
  }

  function publishAnnotation(type: "annotation.created" | "annotation.updated", a: Annotation) {
    publishWorkflow(a.wid, { type, topic: workflowTopic(a.wid), annotation: a });
  }

  async function settingsOf(wid: number): Promise<AutonomySettings> {
    const stored = await repo.getSettings(wid);
    return structuredClone(stored ?? DEFAULT_AUTONOMY);
  }

  /** Workflow as Texera serves it to this caller. Maps Texera refusals to HTTP-style errors. */
  async function loadWorkflow(token: string, wid: number): Promise<{ readonly: boolean; content: WorkflowContent }> {
    try {
      const wf = await texera.getWorkflow(wid, token);
      return { readonly: wf.readonly, content: wf.content };
    } catch (err) {
      if (err instanceof TexeraError) {
        if (err.status === 401 || err.status === 403) throw new ProposalError(403, "No access to this workflow");
        if (err.status === 404) throw new ProposalError(404, "Workflow not found");
        throw new ProposalError(502, `Texera could not answer: ${err.message}`);
      }
      throw err;
    }
  }

  /** The caller must be able to write the workflow (Texera READ-only access is refused). */
  async function writableWorkflow(token: string, wid: number) {
    const wf = await loadWorkflow(token, wid);
    if (wf.readonly) throw new ProposalError(403, "You have read-only access to this workflow");
    return wf;
  }

  /** Live content when a room is loaded (it includes unsaved edits), else Texera's copy. */
  function currentContent(wid: number, fallback: WorkflowContent): WorkflowContent {
    return collabState.rooms.get(collabRoomName(wid))?.latestContent ?? fallback;
  }

  async function mustGet(id: string): Promise<ProposalRecord> {
    const p = await repo.getProposal(id);
    if (!p) throw new ProposalError(404, "Proposal not found");
    return p;
  }

  /**
   * Workflow setting "requester": the requester or the workflow owner may decide.
   * Limitation: Texera exposes the owner only as a name (`/api/access/workflow/owner/:wid`) and the access list leaves
   * the owner out, so the owner is matched by name against the JWT name, not by uid or email. Names are assumed unique.
   */
  async function assertApprover(user: SessionUser, p: ProposalRecord, token: string) {
    const policy = (await settingsOf(p.wid)).proposalApprover;
    if (policy !== "requester" || user.uid === p.requestedBy.uid) return;
    const owner = await texera.getOwnerName(p.wid, token).catch(() => null);
    if (owner !== null && owner === user.name) return;
    throw new ProposalError(
      403,
      "Only the requester or the workflow owner can decide this proposal (workflow setting: requester)",
    );
  }

  function labelOf(content: WorkflowContent, id: string): string {
    const op = content.operators.find(o => o.operatorID === id);
    if (op) return op.customDisplayName || op.operatorType;
    return `link ${id}`;
  }

  /** Latest change_event author per entity, from the ledger (newest event wins). */
  async function latestAuthors(wid: number, entityIds: string[]): Promise<Map<string, string>> {
    const events = await ledger.latestByEntity(wid, entityIds);
    return new Map(events.flatMap(e => (e.entityId ? [[e.entityId, e.authorName ?? ""] as const] : [])));
  }

  async function conflictsOf(wid: number, content: WorkflowContent, ids: string[]) {
    const authors = await latestAuthors(wid, ids);
    return ids.map(entityId => ({
      entityId,
      label: labelOf(content, entityId),
      by: authors.get(entityId) || null,
    }));
  }

  /** Turns a pending proposal stale: releases its locks, resolves its draft annotations, tells the chat. */
  async function markStale(
    p: ProposalRecord,
    conflicts: Proposal["conflicts"],
    reason: string,
  ): Promise<ProposalRecord> {
    const updated = await repo.updateProposal(p.id, {
      status: "stale",
      conflicts,
      decidedBy: null,
      decidedAt: now(),
    });
    // The status is committed; the rest is best-effort so a failing side effect cannot turn this into a 500.
    await safely("release locks", async () => publishLockReleased(p.wid, await repo.releaseLocks(p.wid, p.id)));
    await safely("resolve annotations", () => resolveAnnotations(p, ["draft"]));
    await safely("publish", async () => publishProposal("proposal.updated", updated));
    await safely("system message", () => chat.postSystem(p.chatId, `Proposal #${p.number} is out of date: ${reason}`));
    return updated;
  }

  async function resolveAnnotations(p: ProposalRecord, from: Annotation["status"][]) {
    const moved = await repo.moveProposalAnnotations(p.id, from, "resolved");
    for (const a of moved) publishAnnotation("annotation.updated", a);
  }

  /** Activates the proposal's draft annotations and resolves the ones on operators the commands removed. */
  async function activateAnnotations(p: ProposalRecord, removed: string[]) {
    const active = await repo.moveProposalAnnotations(p.id, ["draft"], "active");
    for (const a of active) publishAnnotation("annotation.updated", a);
    if (removed.length === 0) return;
    const all = await repo.listAnnotations(p.wid, ["active"]);
    for (const a of all) {
      if (a.proposalId === p.id || !removed.includes(a.operatorId)) continue;
      const resolved = await repo.updateAnnotation(a.id, { status: "resolved" });
      publishAnnotation("annotation.updated", resolved);
    }
  }

  function agentContextOf(p: ProposalRecord) {
    return { handle: p.agent.handle, name: p.agent.name, label: `${p.agent.name} (proposal #${p.number})` };
  }

  const structuralCount = (commands: Command[]) => commands.filter(c => c.op !== "annotate").length;

  /** Side effects run after a workflow write has committed: a failure is logged, never turned into an error. */
  async function safely(what: string, work: () => Promise<unknown>): Promise<void> {
    try {
      await work();
    } catch (err) {
      logger.error({ err, what }, "proposal side effect failed after the workflow change");
    }
  }

  /** Revision hashes after an apply: modified, removed and read entities, plus the entities the commands added. */
  function revisionsAfter(content: WorkflowContent, commands: Command[]): Record<string, string> {
    const revisions = computeBaseRevisions(content, commands);
    for (const id of touchedEntities(content, commands).added) {
      const json = entityJson(content, id);
      revisions[id] = json === null ? "absent" : hashString(json);
    }
    return revisions;
  }

  /** Records the proposal's conflicts and status change to the chat, releases locks, and returns the new record. */
  async function decide(
    p: ProposalRecord,
    status: "accepted" | "rejected" | "reverted",
    user: SessionUser,
    extra: { revertCommands?: Command[] | null; appliedRevisions?: Record<string, string> | null } = {},
  ): Promise<ProposalRecord> {
    const updated = await repo.updateProposal(p.id, {
      status,
      decidedBy: { uid: user.uid, name: user.name },
      decidedAt: now(),
      ...extra,
    });
    await safely("release locks", async () => publishLockReleased(p.wid, await repo.releaseLocks(p.wid, p.id)));
    return updated;
  }

  async function staleConflicts(p: ProposalRecord, live: WorkflowContent, ids: string[]) {
    return conflictsOf(p.wid, live, ids);
  }

  /* ------------------------------------------------------------ ProposalPort ------------------------------------------------------------ */

  async function acquireTurnLocks(wid: number, operatorIds: string[], holder: TurnHolder): Promise<LockResult> {
    const lockHolder: LockHolder = { kind: "turn", id: holder.turnId, agentName: holder.agentName };
    const at = now();
    const result = await repo.acquireLocks(wid, operatorIds, lockHolder, ttl(TURN_LOCK_TTL_SECONDS), at);
    if (!result.ok) return result;
    const locks = (await repo.listLocks(wid, at)).filter(l => l.holder.id === holder.turnId);
    publishLocksAcquired(locks);
    return { ok: true };
  }

  async function releaseTurnLocks(wid: number, turnId: string): Promise<void> {
    publishLockReleased(wid, await repo.releaseLocks(wid, turnId));
  }

  async function createFromDraft(rawInput: DraftInput): Promise<Proposal> {
    // Added operators are laid out on free spots before the proposal is stored (the canvas preview shows the same).
    const input: DraftInput = {
      ...rawInput,
      commands: layoutAddedOperators(rawInput.draftContent, rawInput.commands),
    };
    const { wid } = input;
    const settings = await settingsOf(wid);
    const structural = input.commands.some(c => c.op !== "annotate");
    const wf = await loadWorkflow(input.token, wid).catch(() => null);
    const requesterCanWrite = wf !== null && !wf.readonly;
    // Auto applies only if the workflow still matches the draft; otherwise a writer reviews it first.
    const wouldAuto = structural && settings.edit === "auto" && input.mode !== "propose" && requesterCanWrite;
    const changedSinceDraft =
      wouldAuto &&
      wf !== null &&
      checkStale(
        currentContent(wid, wf.content),
        input.commands,
        computeBaseRevisions(input.draftContent, input.commands),
        input.draftContent,
      ).conflicts.length > 0;
    const auto = wouldAuto && !changedSinceDraft;
    // Annotate-only drafts from a writer go live at once; from a read-only requester they wait for a writer.
    const live = !structural && requesterCanWrite;
    const mode: "propose" | "auto" = live || auto ? "auto" : "propose";
    const createdAt = now();

    const record = await repo.insertProposal({
      wid,
      chatId: input.chatId,
      messageId: input.messageId,
      turnId: input.turnId,
      agent: input.agent,
      requestedBy: input.requestedBy,
      title: input.title,
      commands: input.commands,
      baseRevisions: computeBaseRevisions(input.draftContent, input.commands),
      draftContent: input.draftContent,
      mode,
      status: "pending",
      origin: input.origin ?? GROUP_ORIGIN,
      createdAt,
    });

    const attachCard = () => {
      // Every proposal that waits for a decision gets a card; only the live annotate-only case has none to show.
      if (input.messageId && (structural || !live)) {
        return safely("attach the proposal card", () => chat.attachProposal(input.messageId!, record.id));
      }
      return Promise.resolve();
    };

    // Annotations: rationale of every structural command, and the note text of annotate commands.
    const touched = touchedEntities(input.draftContent, input.commands);
    const known = new Set([...input.draftContent.operators.map(o => o.operatorID), ...touched.added]);
    let annotationDrafts: NewAnnotation[] = [];
    for (const cmd of input.commands) {
      const author = {
        kind: "agent" as const,
        handle: input.agent.handle,
        name: input.agent.name,
        turnId: input.turnId,
      };
      if (cmd.op === "annotate") {
        annotationDrafts.push({
          wid,
          operatorId: cmd.operatorId,
          kind: "note",
          text: cmd.text,
          author,
          proposalId: record.id,
          chatId: input.chatId,
          messageId: input.messageId,
          status: "draft",
          createdAt,
        });
        continue;
      }
      if (!cmd.rationale.trim()) continue;
      // Links and removals are shown by the operators they touch, not by their own note.
      const operatorId =
        cmd.op === "addOperator"
          ? cmd.operator.operatorID
          : cmd.op === "addLink" || cmd.op === "removeLink" || cmd.op === "removeOperator"
            ? null
            : cmd.operatorId;
      if (!operatorId || !known.has(operatorId)) continue;
      annotationDrafts.push({
        wid,
        operatorId,
        kind: "explanation",
        text: cmd.rationale,
        author,
        proposalId: record.id,
        chatId: input.chatId,
        messageId: input.messageId,
        status: "draft",
        createdAt,
      });
    }
    // One note per operator and text: the same rationale on several commands is shown once.
    annotationDrafts = annotationDrafts.filter(
      (d, i) =>
        annotationDrafts.findIndex(x => x.operatorId === d.operatorId && x.kind === d.kind && x.text === d.text) === i,
    );

    let current = record;
    if (live) {
      // Annotate-only from a writer: the annotations are the whole change, so they go live at once.
      current = await repo.updateProposal(record.id, { status: "accepted", decidedAt: createdAt });
      for (const draft of annotationDrafts) {
        const a = await repo.insertAnnotation({ ...draft, status: "active" });
        publishAnnotation("annotation.created", a);
      }
      await safely("release turn locks", () => releaseTurnLocks(wid, input.turnId));
    } else if (auto) {
      // Added operators are placed against the workflow as it is now (a person may have moved things since the draft).
      const toApply = layoutAddedOperators(
        wf === null ? input.draftContent : currentContent(wid, wf.content),
        input.commands,
      );
      let result: WriteResult;
      try {
        result = await writer.apply(
          wid,
          input.token,
          { uid: input.requestedBy.uid, name: input.requestedBy.name, email: "", role: "" },
          toApply,
          agentContextOf(record),
        );
      } catch (err) {
        // The write failed: the proposal must not stay pending without a card. It is stale with no conflicts.
        const failed = await repo.updateProposal(record.id, { status: "stale", decidedAt: now() });
        await safely("release turn locks", async () =>
          publishLockReleased(wid, await repo.releaseLocks(wid, input.turnId)),
        );
        publishProposal("proposal.updated", failed);
        await attachCard();
        throw err;
      }
      // Applied: revertible. The turn's locks are no longer needed.
      current = await repo.updateProposal(record.id, {
        status: "accepted",
        decidedBy: null,
        decidedAt: now(),
        revertCommands: inverseCommands(result.before, toApply),
        appliedRevisions: revisionsAfter(result.after, toApply),
      });
      await safely("annotations", async () => {
        for (const draft of annotationDrafts) {
          const a = await repo.insertAnnotation({ ...draft, status: "active" });
          publishAnnotation("annotation.created", a);
        }
        await activateAnnotations(
          current,
          touched.removed.filter(id => input.draftContent.operators.some(o => o.operatorID === id)),
        );
      });
      await safely("release turn locks", async () =>
        publishLockReleased(wid, await repo.releaseLocks(wid, input.turnId)),
      );
      await safely("system message", () =>
        chat.postSystem(
          input.chatId,
          `Texera applied proposal #${record.number} (${structuralCount(input.commands)} changes)`,
        ),
      );
    } else {
      // Propose: supersede older pending proposals of this agent that touch the same entities.
      const mine = writesOf(touched);
      for (const other of await repo.listPending(wid)) {
        if (other.id === record.id) continue;
        if (other.chatId !== input.chatId || other.agent.handle !== input.agent.handle) continue;
        const theirs = writesOf(touchedEntities(other.draftContent ?? input.draftContent, other.commands));
        if (!theirs.some(id => mine.includes(id))) continue;
        const superseded = await repo.updateProposal(other.id, { status: "superseded", decidedAt: now() });
        await safely("release superseded locks", async () =>
          publishLockReleased(wid, await repo.releaseLocks(wid, other.id)),
        );
        await safely("resolve superseded annotations", () => resolveAnnotations(other, ["draft"]));
        publishProposal("proposal.updated", superseded);
      }
      const moved = await repo.moveLocks(
        wid,
        input.turnId,
        { kind: "proposal", id: record.id, agentName: input.agent.name },
        ttl(LOCK_TTL_SECONDS),
        now(),
      );
      publishLocksAcquired(moved);
      for (const draft of annotationDrafts) {
        const a = await repo.insertAnnotation({ ...draft, status: "draft" });
        publishAnnotation("annotation.created", a);
      }
      if (wouldAuto && changedSinceDraft) {
        await safely("changed-since-draft note", () =>
          chat.postSystem(input.chatId, `Changes since the draft — please review proposal #${record.number}`),
        );
      }
    }

    await attachCard();
    publishProposal("proposal.created", current);
    return toDto(current);
  }

  /* ------------------------------------------------------------ service ------------------------------------------------------------ */

  // In-process serialization: every decision on one workflow runs after the previous one finished, so a second
  // accept of the same proposal sees its new status (409) instead of applying twice.
  const chains = new Map<number, Promise<unknown>>();
  function serial<T>(wid: number, work: () => Promise<T>): Promise<T> {
    const prev = chains.get(wid) ?? Promise.resolve();
    const next = prev.then(work, work);
    const tail = next.then(
      () => undefined,
      () => undefined,
    );
    chains.set(wid, tail);
    void tail.then(() => {
      if (chains.get(wid) === tail) chains.delete(wid);
    });
    return next;
  }

  const impl: Omit<ProposalService, "sweepExpired" | "runExclusive"> & {
    sweepHolder(wid: number, holderId: string): Promise<void>;
  } = {
    settings: settingsOf,

    async locks(wid) {
      return repo.listLocks(wid, now());
    },

    acquireTurnLocks,
    releaseTurnLocks,
    createFromDraft,

    async state(_user, token, wid) {
      const wf = await loadWorkflow(token, wid);
      const [proposals, locks, annotations, settings] = await Promise.all([
        repo.listForWid(wid),
        repo.listLocks(wid, now()),
        repo.listAnnotations(wid, ["draft", "active"]),
        settingsOf(wid),
      ]);
      return {
        proposals: proposals.map(toDto),
        locks,
        annotations,
        settings,
        canWrite: !wf.readonly,
        drafts: drafts?.list(wid) ?? [],
      };
    },

    async accept(user, token, proposalId) {
      const p = await mustGet(proposalId);
      const wf = await writableWorkflow(token, p.wid);
      await assertApprover(user, p, token);
      if (p.status !== "pending")
        throw new ProposalError(409, `Proposal #${p.number} is ${p.status}`, { proposal: toDto(p) });

      const live = currentContent(p.wid, wf.content);
      const check = checkStale(live, p.commands, p.baseRevisions, p.draftContent ?? undefined);
      if (check.conflicts.length) {
        const conflicts = await staleConflicts(p, live, check.conflicts);
        const updated = await markStale(
          p,
          conflicts,
          conflicts.map(c => `${c.label}${c.by ? ` changed by ${c.by}` : " changed"}`).join(", "),
        );
        throw new ProposalError(409, "The workflow changed since this proposal was made", {
          proposal: toDto(updated),
          conflicts: updated.conflicts,
        });
      }

      const staleWarnings = (await staleConflicts(p, live, check.warnings)).map(
        c => `${c.label} changed since the proposal was made`,
      );
      // Not atomic with the check above: an edit landing between the check and this write is not detected.
      // The write validates the commands against the live doc, so a removed target is skipped as an error; a field
      // the proposal sets is overwritten by it.
      // Added operators are laid out again against the content as it is now, and that is what gets applied and reverted.
      const applied = layoutAddedOperators(live, p.commands);
      const result = await writer.apply(p.wid, token, user, applied, agentContextOf(p));
      const structuralIds = p.commands.filter(c => c.op !== "annotate").map(c => c.id);
      const failedIds = new Set(result.errors.map(e => e.commandId));
      if (structuralIds.length > 0 && structuralIds.every(id => failedIds.has(id))) {
        // Nothing was applied, so the proposal is not accepted: it is stale, with the reason in the chat.
        const failed = await markStale(p, [], "none of the changes could be applied");
        throw new ProposalError(409, "None of the changes could be applied", { proposal: toDto(failed) });
      }
      const removed = touchedEntities(p.draftContent ?? live, p.commands).removed;
      // The write is committed: from here on, side effects must not fail the request.
      const accepted = await decide(p, "accepted", user, {
        revertCommands: inverseCommands(result.before, applied),
        appliedRevisions: revisionsAfter(result.after, applied),
      });
      await safely("activate annotations", () => activateAnnotations(accepted, removed));
      await safely("publish", async () => publishProposal("proposal.updated", accepted));
      await safely("system message", () =>
        chat.postSystem(
          p.chatId,
          `${user.name} accepted ${p.agent.name}'s proposal #${p.number} (${structuralCount(p.commands)} changes)`,
        ),
      );
      const warnings = [...staleWarnings, ...result.errors.map(e => e.message)];
      return { proposal: toDto(accepted), warnings };
    },

    async reject(user, token, proposalId) {
      const p = await mustGet(proposalId);
      await writableWorkflow(token, p.wid);
      await assertApprover(user, p, token);
      if (p.status !== "pending")
        throw new ProposalError(409, `Proposal #${p.number} is ${p.status}`, { proposal: toDto(p) });
      const rejected = await decide(p, "rejected", user);
      await safely("resolve annotations", () => resolveAnnotations(p, ["draft"]));
      await safely("publish", async () => publishProposal("proposal.updated", rejected));
      await safely("system message", () =>
        chat.postSystem(p.chatId, `${user.name} rejected ${p.agent.name}'s proposal #${p.number}`),
      );
      return toDto(rejected);
    },

    async revert(user, token, proposalId) {
      const p = await mustGet(proposalId);
      const wf = await writableWorkflow(token, p.wid);
      await assertApprover(user, p, token);
      if (p.status !== "accepted" || !p.revertCommands || !p.appliedRevisions) {
        throw new ProposalError(409, `Proposal #${p.number} is ${p.status}; only accepted proposals can be reverted`, {
          proposal: toDto(p),
        });
      }
      // Any entity changed since the proposal was applied blocks the revert.
      const live = currentContent(p.wid, wf.content);
      const changed = Object.entries(p.appliedRevisions)
        .filter(([id, hash]) => {
          const json = entityJson(live, id);
          return (json === null ? "absent" : hashString(json)) !== hash;
        })
        .map(([id]) => id);
      if (changed.length) {
        const conflicts = await staleConflicts(p, live, changed);
        throw new ProposalError(409, "The workflow changed since this proposal was applied", {
          proposal: toDto(p),
          conflicts,
        });
      }

      if (p.revertCommands.length) {
        await writer.apply(p.wid, token, user, p.revertCommands, agentContextOf(p));
      }
      // The workflow change is committed: side effects must not fail the request.
      const reverted = await decide(p, "reverted", user);
      await safely("resolve annotations", () => resolveAnnotations(p, ["active", "draft"]));
      await safely("publish", async () => publishProposal("proposal.updated", reverted));
      await safely("system message", () =>
        chat.postSystem(p.chatId, `${user.name} reverted ${p.agent.name}'s proposal #${p.number}`),
      );
      return toDto(reverted);
    },

    async keep(_user, token, proposalId) {
      const p = await mustGet(proposalId);
      await writableWorkflow(token, p.wid);
      if (p.status !== "pending")
        throw new ProposalError(409, `Proposal #${p.number} is ${p.status}`, { proposal: toDto(p) });
      const at = now();
      publishLocksAcquired(await repo.renewLocks(p.wid, p.id, ttl(LOCK_TTL_SECONDS), at));
      return toDto(p);
    },

    async breakLock(user, token, wid, operatorId) {
      const wf = await writableWorkflow(token, wid);
      const lock = await repo.releaseOperator(wid, operatorId);
      if (!lock) throw new ProposalError(404, "No lock on this operator");
      publishWorkflow(wid, { type: "lock.released", topic: workflowTopic(wid), wid, operatorId });
      if (lock.holder.kind === "proposal") {
        const p = await repo.getProposal(lock.holder.id);
        if (p && p.status === "pending") {
          const label = labelOf(wf.content, operatorId);
          const conflicts = [{ entityId: operatorId, label, by: user.name }];
          await markStale(p, conflicts, `${label} was unlocked by ${user.name}`);
        }
      }
    },

    async resolveAnnotation(_user, token, annotationId) {
      const a = await repo.getAnnotation(annotationId);
      if (!a) throw new ProposalError(404, "Annotation not found");
      await writableWorkflow(token, a.wid);
      if (a.status === "resolved") return a;
      const resolved = await repo.updateAnnotation(a.id, { status: "resolved" });
      publishAnnotation("annotation.updated", resolved);
      return resolved;
    },

    async updateSettings(user, token, wid, partial) {
      await writableWorkflow(token, wid);
      const merged = AutonomySettingsSchema.parse({ ...(await settingsOf(wid)), ...partial });
      await repo.putSettings(wid, merged, user.uid, now());
      publishWorkflow(wid, { type: "settings.updated", topic: workflowTopic(wid), wid, settings: merged });
      return merged;
    },

    async onUserChanges(wid, user, _before, after) {
      for (const p of await repo.listPending(wid)) {
        const check = checkStale(after, p.commands, p.baseRevisions, p.draftContent ?? undefined);
        if (!check.conflicts.length) continue;
        const conflicts = check.conflicts.map(entityId => ({
          entityId,
          label: labelOf(after, entityId),
          by: user.name,
        }));
        await markStale(p, conflicts, conflicts.map(c => `${c.label} changed by ${user.name}`).join(", "));
      }
    },

    async staleAllPending(wid: number, user: SessionUser, reason: string) {
      const pending = await repo.listPending(wid);
      for (const p of pending) {
        const content = p.draftContent;
        const ids = content ? writesOf(touchedEntities(content, p.commands)) : [];
        const conflicts = ids.map(entityId => ({
          entityId,
          label: content ? labelOf(content, entityId) : entityId,
          by: user.name,
        }));
        await markStale(p, conflicts, `${reason} (by ${user.name})`);
      }
      return pending.length;
    },

    async sweepHolder(wid: number, holderId: string) {
      const p = await repo.getProposal(holderId);
      if (!p || p.status !== "pending") return;
      const ops = p.draftContent ? touchedEntities(p.draftContent, p.commands).modified : [];
      const conflicts = (p.draftContent ? await conflictsOf(wid, p.draftContent, ops) : []).map(c => ({
        ...c,
        by: null,
      }));
      await markStale(p, conflicts, "its locks expired after 30 minutes without a keep");
    },
  };

  const widOf = async (proposalId: string) => (await mustGet(proposalId)).wid;

  const service: ProposalService = {
    ...impl,
    createFromDraft: input => serial(input.wid, () => impl.createFromDraft(input)),
    accept: async (user, token, proposalId) =>
      serial(await widOf(proposalId), () => impl.accept(user, token, proposalId)),
    reject: async (user, token, proposalId) =>
      serial(await widOf(proposalId), () => impl.reject(user, token, proposalId)),
    revert: async (user, token, proposalId) =>
      serial(await widOf(proposalId), () => impl.revert(user, token, proposalId)),
    keep: async (user, token, proposalId) => serial(await widOf(proposalId), () => impl.keep(user, token, proposalId)),
    staleAllPending: (wid, user, reason) => serial(wid, () => impl.staleAllPending(wid, user, reason)),
    runExclusive: (wid, work) =>
      serial(wid, () => work({ staleAllPending: (w, u, r) => impl.staleAllPending(w, u, r) })),
    breakLock: (user, token, wid, operatorId) => serial(wid, () => impl.breakLock(user, token, wid, operatorId)),
    onUserChanges: (wid, user, before, after) => serial(wid, () => impl.onUserChanges(wid, user, before, after)),
    async sweepExpired() {
      const at = now();
      for (const { wid, operatorId } of await repo.deleteExpiredTurnLocks(at)) {
        publishWorkflow(wid, { type: "lock.released", topic: workflowTopic(wid), wid, operatorId });
      }
      for (const { wid, holderId } of await repo.expiredHolders(at)) {
        await serial(wid, () => impl.sweepHolder(wid, holderId));
      }
    },
  };
  return service;
}

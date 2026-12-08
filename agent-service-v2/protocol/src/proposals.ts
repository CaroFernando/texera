/**
 * Proposals, locks, annotations and autonomy settings (spec 05, milestone M5).
 */
import { z } from "zod";
import { CommandSchema } from "./commands";

/* ------------------------------------------------------------ proposals ------------------------------------------------------------ */

export const ProposalStatusSchema = z.enum(["pending", "accepted", "rejected", "stale", "superseded", "reverted"]);
export type ProposalStatus = z.infer<typeof ProposalStatusSchema>;

export const ProposalSchema = z.object({
  id: z.string(),
  wid: z.number().int(),
  chatId: z.string(),
  /** The agent reply message that presents this proposal. */
  messageId: z.string().nullable(),
  turnId: z.string(),
  agent: z.object({ handle: z.string(), name: z.string() }),
  /** Who asked (the user whose message started the turn). */
  requestedBy: z.object({ uid: z.number().int(), name: z.string() }),
  /** One-line summary written by the agent, e.g. "Add an age-in-months column". */
  title: z.string(),
  commands: z.array(CommandSchema),
  /** Hash per entity the commands read/modify/remove at draft time (see protocol/commands baseRevisions). */
  baseRevisions: z.record(z.string(), z.string()),
  status: ProposalStatusSchema,
  /** "auto" proposals were applied by the agent itself (autonomy edit: "auto"). */
  mode: z.enum(["propose", "auto"]),
  /** Why it went stale: entity ids that changed, and who changed them when known. */
  conflicts: z.array(z.object({ entityId: z.string(), label: z.string(), by: z.string().nullable() })),
  decidedBy: z.object({ uid: z.number().int(), name: z.string() }).nullable(),
  decidedAt: z.string().nullable(),
  createdAt: z.string(),
  /** Short sequence number per workflow ("proposal #4"). */
  number: z.number().int(),
});
export type Proposal = z.infer<typeof ProposalSchema>;

export const isProposalOpen = (s: ProposalStatus) => s === "pending";

/* ------------------------------------------------------------ locks ------------------------------------------------------------ */

export const LockSchema = z.object({
  wid: z.number().int(),
  operatorId: z.string(),
  holder: z.object({
    kind: z.enum(["proposal", "turn"]),
    /** proposal id or turn id */
    id: z.string(),
    agentName: z.string(),
  }),
  acquiredAt: z.string(),
  expiresAt: z.string(),
});
export type Lock = z.infer<typeof LockSchema>;

/* ------------------------------------------------------------ annotations ------------------------------------------------------------ */

export const AnnotationSchema = z.object({
  id: z.string(),
  wid: z.number().int(),
  operatorId: z.string(),
  kind: z.enum(["explanation", "note", "warning"]),
  /** Markdown, ≤ 1000 chars. */
  text: z.string().max(1000),
  author: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("agent"), handle: z.string(), name: z.string(), turnId: z.string() }),
    z.object({ kind: z.literal("user"), uid: z.number().int(), name: z.string() }),
  ]),
  proposalId: z.string().nullable(),
  chatId: z.string().nullable(),
  messageId: z.string().nullable(),
  /** draft while its proposal is pending, active once accepted (or created directly), resolved when dismissed. */
  status: z.enum(["draft", "active", "resolved"]),
  createdAt: z.string(),
});
export type Annotation = z.infer<typeof AnnotationSchema>;

/* ------------------------------------------------------------ autonomy ------------------------------------------------------------ */

export const AutonomySettingsSchema = z.object({
  /** propose: edits become proposals a teammate accepts. auto: the agent applies its edits (revertible). */
  edit: z.enum(["propose", "auto"]),
  /** Used from M6 (runs). */
  run: z.enum(["ask", "auto", "off"]),
  runMaxPerTurn: z.number().int().min(0).max(10),
  udf: z.enum(["prefer-native", "allowed", "forbidden"]),
  datasetRead: z.boolean(),
  proposalApprover: z.enum(["anyWriter", "requester"]),
  readOnlyUsersCanTrigger: z.object({ edit: z.boolean(), run: z.boolean() }),
});
export type AutonomySettings = z.infer<typeof AutonomySettingsSchema>;

export const DEFAULT_AUTONOMY: AutonomySettings = {
  edit: "propose",
  run: "ask",
  runMaxPerTurn: 2,
  udf: "prefer-native",
  datasetRead: true,
  proposalApprover: "anyWriter",
  readOnlyUsersCanTrigger: { edit: true, run: false },
};

/** PUT /api/v2/workflows/:wid/agent-settings (partial; writers only). */
export const UpdateAutonomySettingsSchema = AutonomySettingsSchema.partial();

/** Lock lifetime for pending proposals, renewable with "keep" (POST .../proposals/:id/keep). */
export const LOCK_TTL_SECONDS = 30 * 60;

/* ------------------------------------------------------------ API ------------------------------------------------------------ */

/**
 * GET  /api/v2/workflows/:wid/state            → WorkflowAgentState
 * POST /api/v2/proposals/:id/accept            → 200 { proposal, warnings: string[] } | 409 { proposal } (stale) | 403
 * POST /api/v2/proposals/:id/reject            → 200 { proposal }
 * POST /api/v2/proposals/:id/revert            → 200 { proposal } | 409 { message, conflicts }
 * POST /api/v2/proposals/:id/keep              → 200 { proposal } (renews its locks)
 * POST /api/v2/workflows/:wid/locks/:operatorId/break → 200 (holder proposal → stale)
 * POST /api/v2/annotations/:id/resolve         → 200 { annotation }
 * PUT  /api/v2/workflows/:wid/agent-settings   → 200 AutonomySettings
 */
export const WorkflowAgentStateSchema = z.object({
  /** Pending proposals plus the 20 most recent decided ones, newest first. */
  proposals: z.array(ProposalSchema),
  locks: z.array(LockSchema),
  /** Draft and active annotations. */
  annotations: z.array(AnnotationSchema),
  settings: AutonomySettingsSchema,
  /** Whether the caller may accept proposals / change settings. */
  canWrite: z.boolean(),
});
export type WorkflowAgentState = z.infer<typeof WorkflowAgentStateSchema>;

/** Frames on the `workflow:<wid>` topic of the events socket (in addition to chat frames). */
export type WorkflowFrame =
  | { type: "proposal.created" | "proposal.updated"; topic: string; proposal: Proposal }
  | { type: "lock.acquired"; topic: string; lock: Lock }
  | { type: "lock.released"; topic: string; wid: number; operatorId: string }
  | { type: "annotation.created" | "annotation.updated"; topic: string; annotation: Annotation }
  | { type: "settings.updated"; topic: string; wid: number; settings: AutonomySettings };

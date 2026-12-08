/**
 * Test doubles for the chat backend: signed users, a fake Texera with owner/share data, a fake user lookup and a
 * ready-to-use chat service on the in-memory repo. Used by the chat, app and events specs only.
 */
import { SignJWT } from "jose";
import type { SessionUser } from "@texera-v2/protocol";
import { verifyToken } from "../auth/jwt";
import {
  TexeraError,
  type TexeraAccessClient,
  type TexeraClient,
  type TexeraWorkflow,
  type WorkflowAccessEntry,
} from "../texera/client";
import { createAccessChecker } from "./access";
import { listMembers, type LookupRow, type UserLookup } from "./members";
import { createMemoryChatRepo } from "./repo";
import { createChatService, type AgentHooks } from "./service";
import { createEventHub } from "../events/hub";
import type { ChatRouteDeps } from "./routes";

export const TEST_SECRET = "test-secret-0123456789abcdef";

export interface TestUser {
  user: SessionUser;
  token: string;
}

/** A login token for a user, verifiable with TEST_SECRET. */
export async function makeUser(uid: number, name = `user${uid}`): Promise<TestUser> {
  const email = `${name}@example.com`;
  const token = await new SignJWT({ userId: uid, sub: name, email, role: "REGULAR" })
    .setProtectedHeader({ alg: "HS256" })
    .setExpirationTime(Math.floor(Date.now() / 1000) + 3600)
    .sign(new TextEncoder().encode(TEST_SECRET));
  return { user: { uid, name, email, role: "REGULAR" }, token };
}

export interface FakeWorkflow {
  owner: string;
  readonly?: boolean;
  shares?: WorkflowAccessEntry[];
}

/**
 * Fake Texera dashboard. A token grants access to the workflows listed for its uid in `grants`; a workflow that
 * is not in `workflows` answers 404; a workflow the token has no grant for answers 403.
 */
export function createFakeTexera(workflows: Record<number, FakeWorkflow>, grants: Record<number, number[]>) {
  const calls = { get: 0 };

  async function uidOf(token: string): Promise<number> {
    const user = await verifyToken(token, TEST_SECRET);
    if (!user) throw new TexeraError(401, "Unauthorized");
    return user.uid;
  }

  async function assertGranted(wid: number, token: string) {
    if (!workflows[wid]) throw new TexeraError(404, "Workflow not found");
    const uid = await uidOf(token);
    if (!(grants[uid] ?? []).includes(wid)) throw new TexeraError(403, "No sufficient access privilege.");
  }

  const client: TexeraClient & TexeraAccessClient = {
    async getWorkflow(wid, token): Promise<TexeraWorkflow> {
      calls.get++;
      await assertGranted(wid, token);
      return {
        wid,
        name: `workflow ${wid}`,
        description: "",
        content: {
          operators: [],
          operatorPositions: {},
          links: [],
          commentBoxes: [],
          settings: { dataTransferBatchSize: 400, executionMode: "PIPELINED" },
        },
        readonly: workflows[wid].readonly ?? false,
      };
    },
    async persistWorkflow() {
      throw new Error("not used in chat tests");
    },
    async getOwnerName(wid, token) {
      await assertGranted(wid, token);
      return workflows[wid].owner;
    },
    async getAccessList(wid, token) {
      await assertGranted(wid, token);
      return workflows[wid].shares ?? [];
    },
  };

  return { client, calls };
}

/** Fake Postgres user table: matches by email or name, like the real lookup. */
export function createFakeLookup(rows: LookupRow[]): UserLookup {
  return async (emails, names) => {
    const e = new Set(emails.map(x => x.toLowerCase()));
    const n = new Set(names);
    return rows.filter(r => e.has(r.email.toLowerCase()) || n.has(r.name));
  };
}

/** A chat service on the memory repo with a ticking clock (one second per read), so message order is stable. */
export function createTestChat(
  opts: {
    workflows?: Record<number, FakeWorkflow>;
    grants?: Record<number, number[]>;
    users?: LookupRow[];
    accessTtlMs?: number;
    accessNow?: () => number;
    agent?: AgentHooks;
  } = {},
) {
  let ticks = Date.parse("2026-12-01T00:00:00Z");
  const clock = () => new Date((ticks += 1000));
  const repo = createMemoryChatRepo(clock);
  const hub = createEventHub();
  const texera = createFakeTexera(opts.workflows ?? { 7: { owner: "alice", shares: [] } }, opts.grants ?? { 1: [7] });
  const access = createAccessChecker(texera.client, { ttlMs: opts.accessTtlMs, now: opts.accessNow });
  const service = createChatService({ repo, access, hub, now: clock, agent: opts.agent, allowUncheckedImages: true });
  const lookup = createFakeLookup(opts.users ?? []);
  const chat: ChatRouteDeps = {
    jwtSecret: TEST_SECRET,
    service,
    listMembers: (wid, token) => listMembers(texera.client, wid, token, lookup),
  };
  return { repo, hub, texera, service, chat, clock };
}

/** Bearer header for a token. */
export const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

/** Parses an event frame from a JSON string. */
export const frame = (raw: string | Buffer | ArrayBuffer) => JSON.parse(raw.toString());

import type postgres from "postgres";
import type { Member } from "@texera-v2/protocol";
import type { TexeraAccessClient } from "../texera/client";

export interface LookupRow {
  uid: number;
  name: string;
  email: string;
}

/** Resolves Texera emails and names to Texera user rows (uid, name, email). */
export type UserLookup = (emails: string[], names: string[]) => Promise<LookupRow[]>;

/** Postgres implementation: the Texera user table lives in the same database as the chat tables. */
export function createUserLookup(sql: postgres.Sql): UserLookup {
  return async (emails, names) => {
    if (emails.length === 0 && names.length === 0) return [];
    const rows = await sql<LookupRow[]>`
      select uid, name, email
      from texera_db."user"
      where email = any(${emails}::text[]) or name = any(${names}::text[])
    `;
    return rows.map(r => ({ uid: Number(r.uid), name: r.name, email: r.email }));
  };
}

const sameEmail = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * The owner row for the owner's name. Several users may share that name; then a user who is not already on the
 * share list wins. If that still leaves more than one candidate, there is no safe guess and the owner is omitted.
 */
export function pickOwner(candidates: LookupRow[], sharedUids: Set<number>): LookupRow | undefined {
  if (candidates.length === 1) return candidates[0];
  const notShared = candidates.filter(u => !sharedUids.has(u.uid));
  return notShared.length === 1 ? notShared[0] : undefined;
}

/**
 * People who can open a workflow, for @mentions: the owner (OWNER) and the share list (READ or WRITE).
 * Entries that do not resolve to a Texera user are dropped, since a mention needs a uid.
 * Sorted by name.
 */
export async function listMembers(
  texera: TexeraAccessClient,
  wid: number,
  token: string,
  lookup: UserLookup,
): Promise<Member[]> {
  const [ownerName, access] = await Promise.all([texera.getOwnerName(wid, token), texera.getAccessList(wid, token)]);
  const found = await lookup(
    access.map(a => a.email),
    ownerName ? [ownerName] : [],
  );

  const sharedUsers = access.map(entry => ({ entry, user: found.find(u => sameEmail(u.email, entry.email)) }));
  const sharedUids = new Set(sharedUsers.flatMap(s => (s.user ? [s.user.uid] : [])));

  const members = new Map<number, Member>();
  const owner = ownerName
    ? pickOwner(
        found.filter(u => u.name === ownerName),
        sharedUids,
      )
    : undefined;
  if (owner) members.set(owner.uid, { uid: owner.uid, name: owner.name, email: owner.email, access: "OWNER" });

  for (const { entry, user } of sharedUsers) {
    if (!user || members.has(user.uid)) continue;
    members.set(user.uid, { uid: user.uid, name: user.name, email: user.email, access: entry.privilege });
  }

  return [...members.values()].sort((a, b) => a.name.localeCompare(b.name));
}

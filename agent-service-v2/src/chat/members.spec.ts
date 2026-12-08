import { describe, expect, it } from "vitest";
import type { TexeraAccessClient, WorkflowAccessEntry } from "../texera/client";
import { createFakeLookup } from "./testkit";
import { listMembers, pickOwner, type LookupRow } from "./members";

function fakeAccess(ownerName: string, shares: WorkflowAccessEntry[]): TexeraAccessClient {
  return {
    getOwnerName: async () => ownerName,
    getAccessList: async () => shares,
  };
}

const alice1: LookupRow = { uid: 1, name: "alice", email: "alice@one.test" };
const alice2: LookupRow = { uid: 5, name: "alice", email: "alice@two.test" };
const bob: LookupRow = { uid: 2, name: "bob", email: "bob@example.com" };

describe("listMembers", () => {
  it("lists the owner as OWNER and each share with its privilege, sorted by name", async () => {
    const members = await listMembers(
      fakeAccess("alice", [{ email: "bob@example.com", name: "bob", privilege: "WRITE" }]),
      7,
      "t",
      createFakeLookup([alice1, bob]),
    );
    expect(members).toEqual([
      { uid: 1, name: "alice", email: "alice@one.test", access: "OWNER" },
      { uid: 2, name: "bob", email: "bob@example.com", access: "WRITE" },
    ]);
  });

  it("resolves a duplicate owner name to the same-named user who is not on the share list", async () => {
    const members = await listMembers(
      fakeAccess("alice", [{ email: "alice@two.test", name: "alice", privilege: "READ" }]),
      7,
      "t",
      createFakeLookup([alice1, alice2]),
    );
    expect(members).toEqual([
      { uid: 1, name: "alice", email: "alice@one.test", access: "OWNER" },
      { uid: 5, name: "alice", email: "alice@two.test", access: "READ" },
    ]);
  });

  it("omits the owner when several users share the name and none can be told apart", async () => {
    const members = await listMembers(fakeAccess("alice", []), 7, "t", createFakeLookup([alice1, alice2]));
    expect(members).toEqual([]);
  });

  it("omits the owner when the name matches several users who are all on the share list", async () => {
    const members = await listMembers(
      fakeAccess("alice", [
        { email: "alice@one.test", name: "alice", privilege: "WRITE" },
        { email: "alice@two.test", name: "alice", privilege: "READ" },
      ]),
      7,
      "t",
      createFakeLookup([alice1, alice2]),
    );
    expect(members.map(m => m.access)).toEqual(["WRITE", "READ"]);
    expect(members.some(m => m.access === "OWNER")).toBe(false);
  });

  it("drops a share entry that matches no Texera user, and keeps the owner", async () => {
    const members = await listMembers(
      fakeAccess("alice", [{ email: "ghost@example.com", name: "ghost", privilege: "READ" }]),
      7,
      "t",
      createFakeLookup([alice1]),
    );
    expect(members).toEqual([{ uid: 1, name: "alice", email: "alice@one.test", access: "OWNER" }]);
  });

  it("gives the owner role to a user who is both owner and share, not a second entry", async () => {
    const members = await listMembers(
      fakeAccess("alice", [{ email: "alice@one.test", name: "alice", privilege: "WRITE" }]),
      7,
      "t",
      createFakeLookup([alice1]),
    );
    expect(members).toEqual([{ uid: 1, name: "alice", email: "alice@one.test", access: "OWNER" }]);
  });
});

describe("pickOwner", () => {
  it("returns the only candidate, even when it is also shared", () => {
    expect(pickOwner([alice1], new Set([1]))).toEqual(alice1);
  });

  it("returns undefined for no candidates or when the choice is still ambiguous", () => {
    expect(pickOwner([], new Set())).toBeUndefined();
    expect(pickOwner([alice1, alice2], new Set())).toBeUndefined();
    expect(pickOwner([alice1, alice2], new Set([1, 5]))).toBeUndefined();
  });
});

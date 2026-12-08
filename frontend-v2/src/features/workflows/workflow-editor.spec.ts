import { describe, expect, it } from "vitest";
import { collabUrl, peersFrom } from "@/features/collab/useCollabDoc";
import { nextDropPosition, remoteCursorsOf, remoteSelectionsOf } from "./presence";

const ana = { uid: 1, name: "Ana", color: "#a00" };
const ben = { uid: 2, name: "Ben", color: "#0a0" };

describe("peersFrom", () => {
  it("drops our own client and states without a user, and sorts by name", () => {
    const states = new Map<number, unknown>([
      [10, { user: ben, selection: ["op-1"], cursor: { x: 1, y: 2 } }],
      [11, { user: ana }],
      [12, {}],
      [99, { user: { uid: 3, name: "Me", color: "#000" } }],
    ]);
    const peers = peersFrom(states, 99);
    expect(peers.map(p => p.user.name)).toEqual(["Ana", "Ben"]);
    expect(peers[0]).toMatchObject({ selection: [], cursor: null });
  });
});

describe("remote presence mapping", () => {
  const peers = [
    { clientId: 1, user: ana, selection: ["op-1", "op-2"], cursor: { x: 5, y: 6 } },
    { clientId: 2, user: ben, selection: ["op-1"], cursor: null },
  ];

  it("groups selections by operator", () => {
    expect(remoteSelectionsOf(peers)).toEqual({
      "op-1": [
        { name: "Ana", color: "#a00" },
        { name: "Ben", color: "#0a0" },
      ],
      "op-2": [{ name: "Ana", color: "#a00" }],
    });
  });

  it("lists cursors only for peers on the canvas", () => {
    expect(remoteCursorsOf(peers)).toEqual([{ id: "1", name: "Ana", color: "#a00", x: 5, y: 6 }]);
  });
});

describe("helpers", () => {
  it("builds ws/wss collab URLs on the same host", () => {
    expect(collabUrl({ protocol: "http:", host: "localhost:5173" })).toBe("ws://localhost:5173/api/v2/collab");
    expect(collabUrl({ protocol: "https:", host: "texera.example" })).toBe("wss://texera.example/api/v2/collab");
  });

  it("cascades click-added operators and wraps after six", () => {
    expect(nextDropPosition(0)).toEqual({ x: 120, y: 120 });
    expect(nextDropPosition(1)).toEqual({ x: 160, y: 160 });
    expect(nextDropPosition(6)).toEqual(nextDropPosition(0));
  });
});

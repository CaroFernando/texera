import type { Command, OperatorPredicate, Proposal, ProposalStatus } from "@texera-v2/protocol";
import { localIso } from "./test-helpers";

export function operator(id: string, type: string, customDisplayName?: string): OperatorPredicate {
  return {
    operatorID: id,
    operatorType: type,
    operatorVersion: "1",
    operatorProperties: {},
    inputPorts: [],
    outputPorts: [],
    showAdvanced: false,
    ...(customDisplayName ? { customDisplayName } : {}),
  } as unknown as OperatorPredicate;
}

export const NAMES: Record<string, string> = { "op-filter": "Filter", "op-csv": "CSV File Scan" };
export const operatorName = (id: string) => NAMES[id];

export function makeProposal(
  overrides: Partial<Proposal> = {},
  commands: Command[] = [
    { id: "c1", op: "setProperties", operatorId: "op-filter", set: { predicates: [] }, rationale: "Keep only adults" },
  ] as Command[],
): Proposal {
  const status: ProposalStatus = overrides.status ?? "pending";
  return {
    id: "p-1",
    wid: 33,
    chatId: "chat-1",
    messageId: "m-1",
    turnId: "turn-1",
    agent: { handle: "texera", name: "Texera" },
    requestedBy: { uid: 2, name: "Ben Lee" },
    title: "Filter adults",
    commands,
    baseRevisions: {},
    status,
    mode: "propose",
    conflicts: [],
    decidedBy: null,
    decidedAt: null,
    createdAt: localIso(2026, 12, 7, 9, 0),
    number: 4,
    origin: { chatVisibility: "group", ownerName: null },
    ...overrides,
  };
}

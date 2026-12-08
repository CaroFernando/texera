import type { Command, Proposal } from "@texera-v2/protocol";

export type OperatorNameLookup = (operatorId: string) => string | undefined;
export type TypeNameLookup = (operatorType: string) => string;

/** Name shown for an operator id that no longer resolves. */
const UNKNOWN_OPERATOR = "an operator";

/** Operator ids a command touches (for hover highlighting). Link removals name no operator. */
export function commandOperatorIds(cmd: Command): string[] {
  switch (cmd.op) {
    case "addOperator":
      return [cmd.operator.operatorID];
    case "addLink":
      return [cmd.link.source.operatorID, cmd.link.target.operatorID];
    case "removeLink":
      return [];
    default:
      return [cmd.operatorId];
  }
}

/**
 * Short human text for one command. `afterName` is set when a new operator is linked from an existing one
 * ("Add Sort after Filter"). Use describeCommands to get that from a batch.
 */
export function describeCommand(
  cmd: Command,
  operatorName: OperatorNameLookup,
  typeName: TypeNameLookup = t => t,
  afterName?: string,
): string {
  const name = (id: string) => operatorName(id) ?? UNKNOWN_OPERATOR;
  switch (cmd.op) {
    case "addOperator": {
      const label = cmd.operator.customDisplayName || typeName(cmd.operator.operatorType) || cmd.operator.operatorType;
      return afterName ? `Add ${label} after ${afterName}` : `Add ${label}`;
    }
    case "removeOperator":
      return `Remove ${name(cmd.operatorId)}`;
    case "setProperties": {
      const keys = [...Object.keys(cmd.set), ...(cmd.unset ?? [])];
      return keys.length > 0 ? `Change ${name(cmd.operatorId)}: ${keys.join(", ")}` : `Change ${name(cmd.operatorId)}`;
    }
    case "renameOperator":
      return `Rename ${name(cmd.operatorId)} to “${cmd.displayName}”`;
    case "addLink":
      return `Link ${name(cmd.link.source.operatorID)} → ${name(cmd.link.target.operatorID)}`;
    case "removeLink":
      return "Unlink a connection";
    case "setDisabled":
      return `${cmd.disabled ? "Disable" : "Enable"} ${name(cmd.operatorId)}`;
    case "annotate":
      return `Note on ${name(cmd.operatorId)}`;
  }
}

/**
 * Describes a whole batch. Operators added in the batch resolve to their names, and a new operator that is
 * linked from an existing one gets "after <that operator>".
 */
export function describeCommands(
  commands: Command[],
  operatorName: OperatorNameLookup,
  typeName?: TypeNameLookup,
): string[] {
  const added = new Map<string, string>();
  for (const cmd of commands) {
    if (cmd.op === "addOperator") {
      added.set(
        cmd.operator.operatorID,
        cmd.operator.customDisplayName || typeName?.(cmd.operator.operatorType) || cmd.operator.operatorType,
      );
    }
  }
  const lookup: OperatorNameLookup = id => operatorName(id) ?? added.get(id);
  const after = new Map<string, string>();
  for (const cmd of commands) {
    if (cmd.op !== "addLink") continue;
    const target = cmd.link.target.operatorID;
    const source = cmd.link.source.operatorID;
    if (added.has(target) && !added.has(source) && !after.has(target)) {
      after.set(target, lookup(source) ?? UNKNOWN_OPERATOR);
    }
  }
  return commands.map(cmd =>
    describeCommand(cmd, lookup, typeName, cmd.op === "addOperator" ? after.get(cmd.operator.operatorID) : undefined),
  );
}

/** "just now", "5 min ago", "3 h ago", then a short date. */
export function relativeTime(iso: string, now: number = Date.now()): string {
  const diff = now - Date.parse(iso);
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export const PROPOSAL_STATUS_LABEL: Record<Proposal["status"], string> = {
  pending: "Pending",
  accepted: "Accepted",
  rejected: "Rejected",
  stale: "Stale",
  superseded: "Superseded",
  reverted: "Reverted",
};

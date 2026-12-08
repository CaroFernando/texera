import type { AutonomySettings, Command } from "@texera-v2/protocol";

/** Who is asking: read-only users may only edit when the workflow lets them. */
export interface PolicyContext {
  requesterCanWrite: boolean;
}

export type PolicyResult = { ok: true } | { ok: false; error: string };

/** What the policy needs about the operator a command adds or changes. */
export interface SchemaInfo {
  operatorType?: string;
  /** From the catalog: true for user-defined-function operators. Derived from operatorType when omitted. */
  isUdf?: boolean;
  /** Required by prefer-native when adding a UDF: why no native operator fits. */
  whyNotNative?: string;
}

/**
 * A user-defined-function operator: its catalog group says so ("UDF", "User-defined"), or its type name does
 * (PythonUDF, lambda, R, Java, ...). The catalog group is the authority; the type name is the fallback.
 */
export function isUdfOperator(operatorType: string, groupName?: string): boolean {
  if (groupName && /udf|user-defined/i.test(groupName)) return true;
  return /udf|python|lambda|\bR\b|java/i.test(operatorType);
}

/**
 * The single place where autonomy settings apply to a command (spec 05). Tools call this before a command enters the
 * draft; they never read settings themselves.
 */
export function evaluate(
  settings: AutonomySettings,
  ctx: PolicyContext,
  cmd: Command,
  schemaInfo: SchemaInfo = {},
): PolicyResult {
  if (!ctx.requesterCanWrite && !settings.readOnlyUsersCanTrigger.edit) {
    return { ok: false, error: "Edits are not allowed for read-only users in this workflow." };
  }
  const udf = schemaInfo.isUdf ?? (schemaInfo.operatorType ? isUdfOperator(schemaInfo.operatorType) : false);
  if (udf && (cmd.op === "addOperator" || cmd.op === "setProperties")) {
    if (settings.udf === "forbidden") {
      return {
        ok: false,
        error: "User-defined operators (UDFs) are forbidden in this workflow. Use a native operator instead.",
      };
    }
    // Editing a UDF that already exists is fine under prefer-native; only adding one needs a reason.
    if (cmd.op === "addOperator" && settings.udf === "prefer-native" && !schemaInfo.whyNotNative?.trim()) {
      return {
        ok: false,
        error:
          "A UDF needs a reason: no native operator fits. Search the catalog again, or pass whyNotNative explaining why.",
      };
    }
  }
  return { ok: true };
}

/**
 * The edit mode a turn runs in: the workflow's setting for writers; read-only requesters get proposals only, and
 * none when the workflow does not let them trigger edits.
 */
export function editMode(settings: AutonomySettings, ctx: PolicyContext): "propose" | "auto" | "none" {
  if (ctx.requesterCanWrite) return settings.edit;
  return settings.readOnlyUsersCanTrigger.edit ? "propose" : "none";
}

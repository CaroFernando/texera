import type { GroupInfo, OperatorMetadata, OperatorSchema } from "@texera-v2/protocol";

export interface CatalogGroup {
  /** The group's own name, e.g. "Join". */
  group: string;
  /** Full path through the group tree, e.g. ["Data Cleaning", "Join"]. */
  path: string[];
  operators: OperatorSchema[];
}

function matches(op: OperatorSchema, needle: string): boolean {
  if (!needle) return true;
  const md = op.additionalMetadata;
  return [md.userFriendlyName, op.operatorType, md.operatorDescription ?? ""].some(text =>
    text.toLowerCase().includes(needle),
  );
}

/**
 * Operators grouped by the texera-web group tree (depth-first, tree order). Operators are
 * placed by `operatorGroupName`; groups with no matching operators are dropped. Operators whose
 * group is missing from the tree are appended at the end. A group name is emitted once.
 */
export function buildCatalog(metadata: OperatorMetadata, query: string): CatalogGroup[] {
  const needle = query.trim().toLowerCase();
  const byGroup = new Map<string, OperatorSchema[]>();
  for (const op of metadata.operators) {
    const name = op.additionalMetadata.operatorGroupName;
    const list = byGroup.get(name);
    if (list) list.push(op);
    else byGroup.set(name, [op]);
  }

  const result: CatalogGroup[] = [];
  const emitted = new Set<string>();
  const emit = (group: string, path: string[]) => {
    if (emitted.has(group)) return;
    emitted.add(group);
    const operators = (byGroup.get(group) ?? []).filter(op => matches(op, needle));
    if (operators.length > 0) result.push({ group, path, operators });
  };

  const walk = (nodes: GroupInfo[] | null | undefined, parent: string[]) => {
    for (const node of nodes ?? []) {
      const path = [...parent, node.groupName];
      emit(node.groupName, path);
      walk(node.children, path);
    }
  };
  walk(metadata.groups, []);

  for (const group of byGroup.keys()) emit(group, [group]);
  return result;
}

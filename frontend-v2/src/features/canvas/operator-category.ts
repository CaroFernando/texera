import type { GroupInfo, OperatorMetadata } from "@texera-v2/protocol";

/** Colour family of an operator on the canvas (CSS variable `--tx-cat-<category>`). */
export type OperatorCategory = "source" | "clean" | "transform" | "aggregate" | "visualize" | "ml" | "code";

/** Groups that pick a category themselves; any other group inherits its parent's. */
const GROUP_CATEGORY: Record<string, OperatorCategory> = {
  "Data Input": "source",
  "Database Connector": "source",
  "External API": "source",
  "Data Cleaning": "clean",
  Search: "clean",
  Utilities: "clean",
  Join: "transform",
  Set: "transform",
  Sort: "transform",
  "Control Block": "transform",
  Aggregate: "aggregate",
  Visualization: "visualize",
  "Machine Learning": "ml",
  "User-defined Functions": "code",
};

/** Category of every group in the tree: its own mapping, else the nearest ancestor's. */
export function groupCategories(groups: GroupInfo[]): Map<string, OperatorCategory> {
  const out = new Map<string, OperatorCategory>();
  const walk = (nodes: GroupInfo[], inherited: OperatorCategory | undefined) => {
    for (const g of nodes) {
      const cat = GROUP_CATEGORY[g.groupName] ?? inherited;
      if (cat) out.set(g.groupName, cat);
      if (g.children) walk(g.children, cat);
    }
  };
  walk(groups, undefined);
  return out;
}

/** operatorType → category, for the operators whose group has one. */
export function operatorCategories(metadata: OperatorMetadata | undefined): Record<string, OperatorCategory> {
  if (!metadata) return {};
  const byGroup = groupCategories(metadata.groups);
  const out: Record<string, OperatorCategory> = {};
  for (const op of metadata.operators) {
    const cat = byGroup.get(op.additionalMetadata.operatorGroupName);
    if (cat) out[op.operatorType] = cat;
  }
  return out;
}

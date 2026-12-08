import { getWorkflowMaps, readOperator, type OperatorPredicate } from "@texera-v2/protocol";
import { useEffect, useState } from "react";
import type * as Y from "yjs";

/**
 * The operator as a plain object, kept in sync with the doc: re-reads on any change to this
 * operator's fields or properties, and when the operator is added or removed.
 * Resolves to undefined while the operator does not exist.
 */
export function useOperator(doc: Y.Doc, operatorID: string): OperatorPredicate | undefined {
  const [op, setOp] = useState(() => readOperator(doc, operatorID));

  useEffect(() => {
    const operators = getWorkflowMaps(doc).operators;
    let attached: Y.Map<unknown> | undefined;

    const refresh = () => setOp(readOperator(doc, operatorID));
    const onDeep = () => refresh();
    const attach = () => {
      const current = operators.get(operatorID);
      if (current === attached) return;
      attached?.unobserveDeep(onDeep);
      attached = current;
      attached?.observeDeep(onDeep);
      refresh();
    };
    const onOperatorsChanged = () => attach();

    operators.observe(onOperatorsChanged);
    attach();
    return () => {
      operators.unobserve(onOperatorsChanged);
      attached?.unobserveDeep(onDeep);
    };
  }, [doc, operatorID]);

  return op;
}

import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { ConsoleMessage, ResultPage, RunResult, WorkflowFatalError } from "@texera-v2/protocol";
import { ChevronDown, ChevronUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { Spinner } from "@/components/ui/spinner";
import { columnsOf, stringifyCell, truncate } from "./format";
import { visualizationHtml, withCsp } from "./html-output";
import { pageCount, rowRangeLabel } from "./pagination";

type TabId = "result" | "console" | "errors" | "agent-run";

export interface AgentRunTab {
  label: string;
  result: RunResult | null;
  loading: boolean;
}

export interface ResultsPanelProps {
  open: boolean;
  onToggle: () => void;
  /** Drawer height in px when open. Default 280. */
  height?: number;
  operators: { id: string; label: string }[];
  activeOperatorId: string | null;
  onSelectOperator: (operatorId: string) => void;
  page: ResultPage | null;
  /** 1-based. */
  pageIndex: number;
  pageSize: number;
  totalRows: number;
  onPage: (pageIndex: number) => void;
  loading: boolean;
  /** Visualization output: rows whose HTML is rendered in a sandboxed iframe instead of a table. */
  snapshot?: Record<string, unknown>[];
  console: ConsoleMessage[];
  errors: WorkflowFatalError[];
  agentRunTab?: AgentRunTab;
}

/** Bottom drawer with Result / Console / Errors (and an agent run tab when one is given). */
export function ResultsPanel(props: ResultsPanelProps) {
  const { open, onToggle, height = 280, agentRunTab, errors } = props;
  const uid = useId();
  const [tab, setTab] = useState<TabId>("result");
  const tabRefs = useRef<Partial<Record<TabId, HTMLButtonElement | null>>>({});

  const tabs: { id: TabId; label: ReactNode }[] = [
    { id: "result", label: "Result" },
    { id: "console", label: "Console" },
    {
      id: "errors",
      label:
        errors.length > 0 ? (
          <>
            Errors <span className="text-err">{errors.length}</span>
          </>
        ) : (
          "Errors"
        ),
    },
    ...(agentRunTab ? [{ id: "agent-run" as const, label: agentRunTab.label }] : []),
  ];

  const onTabKey = (e: KeyboardEvent<HTMLElement>, index: number) => {
    let next = -1;
    if (e.key === "ArrowRight") next = (index + 1) % tabs.length;
    else if (e.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = tabs.length - 1;
    if (next < 0) return;
    e.preventDefault();
    const id = tabs[next]!.id;
    setTab(id);
    tabRefs.current[id]?.focus();
  };

  const bodyId = `${uid}-body`;

  return (
    <section
      aria-label="Results"
      className="flex flex-col border-t border-line bg-surface"
      style={open ? { height } : undefined}
    >
      <div className="flex shrink-0 items-center gap-2 px-3 py-1.5">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={onToggle}
          className="flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[12.5px] font-semibold text-ink hover:bg-ink/[0.06]"
        >
          {open ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
          Results
        </button>
        {open && (
          <div role="tablist" aria-label="Results sections" className="flex items-center gap-1">
            {tabs.map((t, i) => {
              const selected = tab === t.id;
              return (
                <button
                  key={t.id}
                  ref={el => {
                    tabRefs.current[t.id] = el;
                  }}
                  type="button"
                  role="tab"
                  id={`${uid}-tab-${t.id}`}
                  aria-selected={selected}
                  aria-controls={`${uid}-panel-${t.id}`}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => setTab(t.id)}
                  onKeyDown={e => onTabKey(e, i)}
                  className={cn(
                    "rounded-md px-2 py-0.5 text-[12px]",
                    selected ? "bg-paper font-medium text-ink" : "text-ink-2 hover:text-ink",
                  )}
                >
                  {t.label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {open && (
        <div id={bodyId} className="flex min-h-0 flex-1 flex-col border-t border-line">
          <div
            role="tabpanel"
            id={`${uid}-panel-${tab}`}
            aria-labelledby={`${uid}-tab-${tab}`}
            className="flex min-h-0 flex-1 flex-col"
          >
            {tab === "result" && <ResultTab {...props} />}
            {tab === "console" && <ConsoleTab messages={props.console} />}
            {tab === "errors" && <ErrorsTab errors={errors} operators={props.operators} />}
            {tab === "agent-run" && agentRunTab && <AgentRunTabBody tab={agentRunTab} />}
          </div>
        </div>
      )}
    </section>
  );
}

function ResultTab({
  operators,
  activeOperatorId,
  onSelectOperator,
  page,
  pageIndex,
  pageSize,
  totalRows,
  onPage,
  loading,
  snapshot,
}: ResultsPanelProps) {
  if (operators.length === 0 || activeOperatorId === null) {
    return <Empty>Run the workflow to see results.</Empty>;
  }
  const label = operators.find(o => o.id === activeOperatorId)?.label ?? activeOperatorId;
  const visualization = snapshot ? visualizationHtml(snapshot) : null;
  const pages = pageCount(totalRows, pageSize);

  return (
    <>
      <div className="flex shrink-0 items-center gap-2 px-3 py-1.5">
        <label className="flex items-center gap-1.5 text-[12px] text-ink-2">
          Operator
          <select
            aria-label="Operator"
            value={activeOperatorId}
            onChange={e => onSelectOperator(e.target.value)}
            className="max-w-[220px] rounded-md border border-line bg-transparent px-1 py-0.5 text-[12px] text-ink"
          >
            {operators.map(o => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {visualization !== null ? (
        <iframe
          title={`Visualization of ${label}`}
          sandbox="allow-scripts"
          srcDoc={withCsp(visualization)}
          className="min-h-0 w-full flex-1 border-0 bg-white"
        />
      ) : loading ? (
        <div className="flex flex-1 items-center justify-center gap-2 text-[12.5px] text-ink-2">
          <Spinner size={13} label="Loading results" /> Loading results…
        </div>
      ) : page === null ? (
        <Empty>No output yet.</Empty>
      ) : (
        <>
          <ResultTable columns={columnsOf(page.schema, page.table)} types={page.schema} rows={page.table} />
          <nav
            aria-label="Pagination"
            className="flex shrink-0 items-center gap-2 border-t border-line px-3 py-1.5 text-[12px] text-ink-2"
          >
            <Button
              size="sm"
              aria-label="Previous page"
              disabled={pageIndex <= 1}
              onClick={() => onPage(pageIndex - 1)}
            >
              Previous
            </Button>
            <Button
              size="sm"
              aria-label="Next page"
              disabled={pageIndex >= pages}
              onClick={() => onPage(pageIndex + 1)}
            >
              Next
            </Button>
            <span className="ml-auto tabular-nums">{rowRangeLabel(pageIndex, pageSize, totalRows)}</span>
            <span className="tabular-nums text-ink-3">{`Page ${pageIndex} of ${pages}`}</span>
          </nav>
        </>
      )}
    </>
  );
}

function ResultTable({
  columns,
  types,
  rows,
}: {
  columns: string[];
  types: { attributeName: string; attributeType: string }[];
  rows: Record<string, unknown>[];
}) {
  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <table className="w-full border-collapse text-left text-[12px]">
        <thead className="sticky top-0 bg-surface">
          <tr>
            {columns.map(c => {
              const type = types.find(a => a.attributeName === c)?.attributeType;
              return (
                <th
                  key={c}
                  scope="col"
                  className="border-b border-line px-2 py-1 font-semibold whitespace-nowrap text-ink"
                >
                  {c}
                  {type && <span className="ml-1 font-mono text-[10px] font-normal text-ink-3">{type}</span>}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={Math.max(columns.length, 1)} className="px-2 py-3 text-ink-3">
                No rows.
              </td>
            </tr>
          )}
          {rows.map((row, i) => (
            <tr key={i} className="border-b border-line/60">
              {columns.map(c => {
                const text = stringifyCell(row[c]);
                return (
                  <td key={c} title={text} className="max-w-[320px] px-2 py-1 font-mono text-ink-2">
                    {truncate(text)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ConsoleTab({ messages }: { messages: ConsoleMessage[] }) {
  if (messages.length === 0) return <Empty>No console output.</Empty>;
  return (
    <ul aria-label="Console" className="min-h-0 flex-1 divide-y divide-line overflow-y-auto">
      {messages.map((m, i) => (
        <li key={i} className="px-3 py-1.5 text-[12px]">
          <div className="flex items-baseline gap-2">
            <span className="font-semibold text-ink">{m.title}</span>
            <span className="text-ink-3">{`${m.source} · worker ${m.workerId}`}</span>
          </div>
          <pre className="font-mono whitespace-pre-wrap text-ink-2">{m.message}</pre>
        </li>
      ))}
    </ul>
  );
}

function ErrorsTab({
  errors,
  operators,
}: {
  errors: WorkflowFatalError[];
  operators: { id: string; label: string }[];
}) {
  if (errors.length === 0) return <Empty>No errors.</Empty>;
  return (
    <ul aria-label="Errors" className="min-h-0 flex-1 divide-y divide-line overflow-y-auto">
      {errors.map((e, i) => (
        <li key={i} className="px-3 py-1.5 text-[12px]">
          <div className="text-err">
            <span className="font-semibold">{operators.find(o => o.id === e.operatorId)?.label ?? e.operatorId}</span>
            {`: ${e.message}`}
          </div>
          {e.details && (
            <details className="mt-0.5 text-ink-3">
              <summary className="cursor-pointer">Details</summary>
              <pre className="font-mono whitespace-pre-wrap">{e.details}</pre>
            </details>
          )}
        </li>
      ))}
    </ul>
  );
}

function AgentRunTabBody({ tab }: { tab: AgentRunTab }) {
  if (tab.loading) {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 text-[12.5px] text-ink-2">
        <Spinner size={13} label="Loading run result" /> Loading run result…
      </div>
    );
  }
  if (!tab.result) return <Empty>No result for this run.</Empty>;
  const { rows, totalRowCount, truncated } = tab.result;
  const total = totalRowCount ?? rows.length;
  return (
    <>
      <div className="shrink-0 px-3 py-1.5 text-[12px] text-ink-2">
        {`Showing ${rows.length} of ${total} rows${truncated ? " (truncated)" : ""}`}
      </div>
      <ResultTable columns={columnsOf(undefined, rows)} types={[]} rows={rows} />
    </>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="flex flex-1 items-center justify-center px-3 py-6 text-[12.5px] text-ink-3">{children}</p>;
}

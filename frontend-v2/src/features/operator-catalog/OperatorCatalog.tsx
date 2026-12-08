import { ChevronDown, ChevronRight, Search, X } from "lucide-react";
import { type KeyboardEvent, useMemo, useState } from "react";
import type { OperatorMetadata, OperatorSchema } from "@texera-v2/protocol";
import { cn } from "@/components/ui/cn";
import { buildCatalog } from "./catalog-model";

export const OPERATOR_DRAG_TYPE = "application/x-texera-operator";

export interface OperatorCatalogProps {
  metadata: OperatorMetadata;
  onAdd: (operatorType: string) => void;
  onClose?: () => void;
  disabled?: boolean;
}

function OperatorRow({
  op,
  disabled,
  onAdd,
}: {
  op: OperatorSchema;
  disabled: boolean;
  onAdd: (operatorType: string) => void;
}) {
  const md = op.additionalMetadata;
  const add = () => {
    if (!disabled) onAdd(op.operatorType);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      add();
    }
  };
  return (
    <div
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-disabled={disabled || undefined}
      draggable={!disabled}
      title={md.operatorDescription}
      onClick={add}
      onKeyDown={onKeyDown}
      onDragStart={e => {
        if (disabled) {
          e.preventDefault();
          return;
        }
        e.dataTransfer.setData(OPERATOR_DRAG_TYPE, op.operatorType);
        e.dataTransfer.effectAllowed = "copy";
      }}
      className={cn(
        "flex items-start gap-2 rounded-lg px-1.5 py-1.5 text-left select-none",
        disabled
          ? "cursor-not-allowed opacity-60"
          : "cursor-grab hover:bg-paper focus-visible:bg-paper focus-visible:outline-none",
      )}
    >
      <img
        src={`/operator_images/${op.operatorType}.png`}
        alt=""
        draggable={false}
        className="mt-0.5 size-6 shrink-0 object-contain dark:[filter:invert(1)_hue-rotate(180deg)]"
        onError={e => {
          e.currentTarget.style.visibility = "hidden";
        }}
      />
      <span className="min-w-0">
        <span className="block truncate text-[12.5px] font-medium text-ink">{md.userFriendlyName}</span>
        {md.operatorDescription ? (
          <span className="block truncate text-[11px] leading-tight text-ink-3">{md.operatorDescription}</span>
        ) : null}
      </span>
    </div>
  );
}

export function OperatorCatalog({ metadata, onAdd, onClose, disabled = false }: OperatorCatalogProps) {
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const groups = useMemo(() => buildCatalog(metadata, query), [metadata, query]);
  const searching = query.trim().length > 0;

  const toggle = (key: string) =>
    setCollapsed(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <div className="flex h-full w-[260px] flex-col border-r border-line bg-sidebar">
      <div className="flex items-center gap-2 p-2.5">
        <div className="flex flex-1 items-center gap-1.5 rounded-lg border border-line bg-paper px-2">
          <Search size={13} className="text-ink-3" aria-hidden="true" />
          <input
            type="search"
            autoFocus
            aria-label="Find an operator"
            placeholder="Find an operator"
            value={query}
            onChange={e => setQuery(e.target.value)}
            className="h-7 min-w-0 flex-1 bg-transparent text-[12.5px] text-ink outline-none placeholder:text-ink-3"
          />
        </div>
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close operator catalog"
            className="cursor-pointer text-ink-3 hover:text-ink"
          >
            <X size={14} />
          </button>
        ) : null}
      </div>

      <div className="flex-1 overflow-auto px-2 pb-3">
        {groups.length === 0 ? (
          <p className="px-1.5 py-6 text-center text-[12.5px] text-ink-3">No operators match “{query.trim()}”.</p>
        ) : null}
        {groups.map(g => {
          const key = g.path.join(" › ");
          const open = searching || !collapsed.has(key);
          return (
            <section key={key} className="mt-2">
              <button
                type="button"
                aria-expanded={open}
                onClick={() => toggle(key)}
                className="flex w-full cursor-pointer items-center gap-1 px-1.5 pb-1 text-left text-[10.5px] font-semibold tracking-wide text-ink-3 uppercase hover:text-ink"
              >
                {open ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronRight size={12} aria-hidden="true" />}
                <span className="truncate">{g.path.join(" › ")}</span>
              </button>
              {open ? (
                <div className="flex flex-col gap-0.5">
                  {g.operators.map(op => (
                    <OperatorRow key={op.operatorType} op={op} disabled={disabled} onAdd={onAdd} />
                  ))}
                </div>
              ) : null}
            </section>
          );
        })}
      </div>
    </div>
  );
}

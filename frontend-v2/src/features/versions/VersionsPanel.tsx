import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { VersionEntry } from "@/lib/api/versions";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { Spinner } from "@/components/ui/spinner";
import { dayLabel, formatTime } from "@/features/chat/format";
import { relativeTime } from "@/features/chat/proposal-format";

export type VersionSummary = Pick<VersionEntry, "vId" | "creationTime">;

export interface VersionsPanelProps {
  /** Newest first, as the server returns them. */
  versions: VersionSummary[];
  loading: boolean;
  selectedVid: number | null;
  onSelect: (vid: number) => void;
  /** Text after "Previewing version from". Defaults to the day and time of the selected version. */
  previewLabel?: string;
  canRestore: boolean;
  restoring?: boolean;
  error?: string | null;
  onRestore: (vid: number) => void;
  onClone: (vid: number) => void;
  onClose: () => void;
}

interface DayGroup {
  label: string;
  items: VersionSummary[];
}

/** Consecutive versions from the same local day, in the given order. */
function groupByDay(versions: VersionSummary[]): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const v of versions) {
    const iso = new Date(v.creationTime).toISOString();
    const label = dayLabel(iso);
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.items.push(v);
    else groups.push({ label, items: [v] });
  }
  return groups;
}

/** Side drawer listing saved versions. Selecting one previews it; restoring is confirmed first. */
export function VersionsPanel({
  versions,
  loading,
  selectedVid,
  onSelect,
  previewLabel,
  canRestore,
  restoring = false,
  error = null,
  onRestore,
  onClone,
  onClose,
}: VersionsPanelProps) {
  const [confirming, setConfirming] = useState(false);
  const selected = versions.find(v => v.vId === selectedVid) ?? null;
  const groups = groupByDay(versions);
  const selectedIso = selected ? new Date(selected.creationTime).toISOString() : null;

  return (
    <aside aria-label="Version history" className="flex h-full w-72 flex-col border-l border-line bg-surface">
      <div className="flex shrink-0 items-center justify-between border-b border-line px-3 py-2.5">
        <h2 className="text-[13.5px] font-semibold text-ink">Versions</h2>
        <button
          type="button"
          aria-label="Close versions"
          onClick={onClose}
          className="grid size-7 cursor-pointer place-items-center rounded-md text-ink-2 hover:bg-ink/[0.06] hover:text-ink"
        >
          <X size={15} />
        </button>
      </div>

      {selected && selectedIso && (
        <div role="status" className="shrink-0 border-b border-line bg-agent-soft px-3 py-2 text-[12px] text-ink">
          {`Previewing version from ${previewLabel ?? `${dayLabel(selectedIso)} ${formatTime(selectedIso)}`}`}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-[12.5px] text-ink-2">
            <Spinner size={13} label="Loading versions" /> Loading versions…
          </div>
        ) : versions.length === 0 ? (
          <p className="px-2 py-8 text-center text-[12.5px] text-ink-3">No saved versions yet.</p>
        ) : (
          groups.map(group => (
            <section key={group.label} aria-label={group.label} className="mb-2">
              <h3 className="px-2 py-1 text-[11px] font-medium tracking-wide text-ink-3 uppercase">{group.label}</h3>
              <ul>
                {group.items.map(v => {
                  const iso = new Date(v.creationTime).toISOString();
                  const isSelected = v.vId === selectedVid;
                  return (
                    <li key={v.vId}>
                      <button
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => {
                          setConfirming(false);
                          onSelect(v.vId);
                        }}
                        className={cn(
                          "flex w-full cursor-pointer items-center justify-between rounded-md px-2 py-1.5 text-left text-[12.5px] hover:bg-paper",
                          isSelected && "bg-agent-soft text-ink",
                        )}
                      >
                        <span className="font-mono tabular-nums">{formatTime(iso)}</span>
                        <span className="text-ink-3">{relativeTime(iso)}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))
        )}
      </div>

      {selected && (
        <div className="flex shrink-0 flex-col gap-2 border-t border-line p-3">
          <Button variant="primary" size="sm" onClick={() => setConfirming(true)} disabled={!canRestore || restoring}>
            {restoring ? (
              <>
                <Spinner size={12} label="Restoring" />
                Restoring…
              </>
            ) : (
              "Restore this version"
            )}
          </Button>
          {!canRestore && <p className="text-[11.5px] text-ink-3">Only people who can edit can restore a version.</p>}
          <Button size="sm" onClick={() => onClone(selected.vId)}>
            Copy to new workflow
          </Button>
        </div>
      )}

      {error && (
        <p role="alert" className="shrink-0 border-t border-line px-3 py-2 text-[12px] text-err">
          {error}
        </p>
      )}

      {confirming && selected && (
        <RestoreConfirm
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            onRestore(selected.vId);
          }}
        />
      )}
    </aside>
  );
}

function RestoreConfirm({ onCancel, onConfirm }: { onCancel: () => void; onConfirm: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onCancel();
    }
  };
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/30 p-4">
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="restore-version-title"
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className="w-full max-w-sm rounded-xl bg-surface p-5 shadow-xl outline-none"
      >
        <h3 id="restore-version-title" className="text-[14px] font-semibold text-ink">
          Restore this version?
        </h3>
        <p className="mt-1.5 text-[12.5px] text-ink-2">Restore for everyone? Pending proposals become out of date.</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button onClick={onCancel}>Cancel</Button>
          <Button variant="primary" onClick={onConfirm}>
            Restore
          </Button>
        </div>
      </div>
    </div>
  );
}

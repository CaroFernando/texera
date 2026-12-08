import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { AutonomySettings } from "@texera-v2/protocol";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

export interface AgentSettingsDialogProps {
  open: boolean;
  settings: AutonomySettings;
  /** False for read-only members: the settings are shown but cannot change. */
  canEdit: boolean;
  saving?: boolean;
  error?: string | null;
  /** Receives only the fields that changed. */
  onSave: (changes: Partial<AutonomySettings>) => void;
  onClose: () => void;
}

/** Workflow agent settings: how it edits, Python UDF policy, who may accept proposals. */
export function AgentSettingsDialog(props: AgentSettingsDialogProps) {
  if (!props.open) return null;
  return <SettingsForm {...props} />;
}

function changedFields(before: AutonomySettings, after: AutonomySettings): Partial<AutonomySettings> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(after) as (keyof AutonomySettings)[]) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) out[key] = after[key];
  }
  return out as Partial<AutonomySettings>;
}

interface Option<T extends string> {
  value: T;
  label: string;
  hint?: string;
}

function RadioGroup<T extends string>({
  name,
  legend,
  value,
  options,
  disabled,
  onChange,
  note,
}: {
  name: string;
  legend: string;
  value: T;
  options: Option<T>[];
  disabled: boolean;
  onChange: (value: T) => void;
  note?: string;
}) {
  return (
    <fieldset disabled={disabled} className="space-y-1.5">
      <legend className="mb-1 text-[12px] font-semibold text-ink">
        {legend}
        {note && <span className="ml-2 font-normal text-ink-3">{note}</span>}
      </legend>
      {options.map(o => (
        <label
          key={o.value}
          className="flex cursor-pointer items-start gap-2 text-[13px] text-ink disabled:cursor-not-allowed"
        >
          <input
            type="radio"
            name={name}
            value={o.value}
            checked={value === o.value}
            onChange={() => onChange(o.value)}
            className="mt-1"
          />
          <span>
            {o.label}
            {o.hint && <span className="block text-[11.5px] text-ink-3">{o.hint}</span>}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

function SettingsForm({ settings, canEdit, saving = false, error = null, onSave, onClose }: AgentSettingsDialogProps) {
  const [draft, setDraft] = useState<AutonomySettings>(settings);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    dialogRef.current?.focus();
  }, []);

  const set = <K extends keyof AutonomySettings>(key: K, value: AutonomySettings[K]) =>
    setDraft(d => ({ ...d, [key]: value }));
  const changes = changedFields(settings, draft);
  const hasChanges = Object.keys(changes).length > 0;
  const readOnly = !canEdit;

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  };

  const submit = () => {
    if (!canEdit || !hasChanges || saving) return;
    onSave(changes);
  };

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/30 p-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="agent-settings-title"
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-xl bg-surface p-5 shadow-xl outline-none"
      >
        <h2 id="agent-settings-title" className="text-[15px] font-semibold text-ink">
          Texera settings for this workflow
        </h2>
        {readOnly && (
          <p className="mt-1 text-[12px] text-ink-3">
            Only people who can edit this workflow can change these settings.
          </p>
        )}

        <div className="mt-4 space-y-5">
          <RadioGroup
            name="edit-mode"
            legend="Edits"
            disabled={readOnly}
            value={draft.edit}
            onChange={v => set("edit", v)}
            options={[
              { value: "propose", label: "Propose changes for review", hint: "A teammate accepts each change." },
              {
                value: "auto",
                label: "Apply changes directly",
                hint: "Applied at once; anyone can revert them.",
              },
            ]}
          />

          <RadioGroup
            name="udf"
            legend="Python UDFs"
            disabled={readOnly}
            value={draft.udf}
            onChange={v => set("udf", v)}
            options={[
              { value: "prefer-native", label: "Prefer built-in operators" },
              { value: "allowed", label: "Allowed" },
              { value: "forbidden", label: "Never" },
            ]}
          />

          <RadioGroup
            name="approver"
            legend="Who can accept proposals"
            disabled={readOnly}
            value={draft.proposalApprover}
            onChange={v => set("proposalApprover", v)}
            options={[
              { value: "anyWriter", label: "Anyone who can edit" },
              { value: "requester", label: "Only the person who asked, and the owner" },
            ]}
          />

          <fieldset disabled={readOnly}>
            <legend className="mb-1 text-[12px] font-semibold text-ink">Read-only members</legend>
            <label className="flex cursor-pointer items-center gap-2 text-[13px] text-ink">
              <input
                type="checkbox"
                checked={draft.readOnlyUsersCanTrigger.edit}
                onChange={e =>
                  set("readOnlyUsersCanTrigger", { ...draft.readOnlyUsersCanTrigger, edit: e.target.checked })
                }
              />
              Read-only members can ask for edits
            </label>
          </fieldset>

          <RadioGroup
            name="run"
            legend="Run settings"
            note="Coming with workflow runs"
            disabled
            value={draft.run}
            onChange={() => undefined}
            options={[
              { value: "ask", label: "Ask before running" },
              { value: "auto", label: "Run automatically" },
              { value: "off", label: "Never run" },
            ]}
          />
        </div>

        {error && (
          <p role="alert" className="mt-4 text-[12px] text-err">
            {error}
          </p>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <Button onClick={onClose}>{readOnly ? "Close" : "Cancel"}</Button>
          {!readOnly && (
            <Button variant="primary" onClick={submit} disabled={!hasChanges || saving}>
              {saving ? (
                <>
                  <Spinner size={12} label="Saving" />
                  Saving…
                </>
              ) : (
                "Save"
              )}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

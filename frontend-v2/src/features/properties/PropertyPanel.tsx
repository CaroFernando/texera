import Form from "@rjsf/core";
import type { IChangeEvent } from "@rjsf/core";
import validator from "@rjsf/validator-ajv8";
import {
  canonicalJson,
  patchOperatorProperties,
  readOperator,
  setOperatorField,
  type OperatorSchema,
} from "@texera-v2/protocol";
import { Lock, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type * as Y from "yjs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useOperator } from "./useOperator";
import { buildUiSchema, cleanSchema } from "./schema-ui";
import "./properties.css";

export const PROPERTY_DEBOUNCE_MS = 300;

export interface PropertyPanelProps {
  doc: Y.Doc;
  operatorID: string;
  /** Undefined when the operator type is not in the catalog. */
  schema: OperatorSchema | undefined;
  /** Transaction origin for the writes this panel makes (so undo and the ledger can attribute them). */
  origin: object;
  readOnly?: boolean;
  onClose?: () => void;
  /** Label of the agent proposal or turn holding a lock on this operator (e.g. "proposal #4"). */
  lockedBy?: string | null;
  /** Shown as "Break lock" while the operator is locked. */
  onBreakLock?: () => void;
}

type Props = Record<string, unknown>;

/**
 * Edits one operator's properties and display name. Form edits are written to the doc after a
 * short pause; only the keys the user changed are written, so concurrent edits to other keys
 * merge. Remote changes update the form, except for keys the user is editing.
 */
export function PropertyPanel({
  doc,
  operatorID,
  schema,
  origin,
  readOnly = false,
  onClose,
  lockedBy = null,
  onBreakLock,
}: PropertyPanelProps) {
  const op = useOperator(doc, operatorID);
  // A locked operator is shown read-only: nothing is written to the doc while the lock is held.
  const locked = Boolean(lockedBy);
  const isReadOnly = readOnly || locked;
  const lockedRef = useRef(locked);
  useEffect(() => {
    lockedRef.current = locked;
  }, [locked]);

  const rjsfSchema = useMemo(() => (schema ? cleanSchema(schema.jsonSchema) : undefined), [schema]);
  const uiSchema = useMemo(() => (schema ? buildUiSchema(schema.jsonSchema) : undefined), [schema]);

  const remoteProps = op?.operatorProperties;
  const [form, setForm] = useState<Props>(() => remoteProps ?? {});
  const latest = useRef<Props>(form);
  const dirty = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const commitLocal = useCallback((next: Props) => {
    latest.current = next;
    setForm(next);
  }, []);

  // Remote (or our own, after a flush) changes: take them, but keep keys the user is editing.
  useEffect(() => {
    if (!remoteProps) return;
    const next: Props = { ...remoteProps };
    for (const key of dirty.current) {
      if (key in latest.current) next[key] = latest.current[key];
      else delete next[key];
    }
    commitLocal(next);
  }, [remoteProps, commitLocal]);

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    if (dirty.current.size === 0) return;
    if (lockedRef.current) {
      // Edits made before the lock arrived are dropped rather than written over the agent's work.
      dirty.current.clear();
      return;
    }
    const set: Props = {};
    const unset: string[] = [];
    for (const key of dirty.current) {
      const value = latest.current[key];
      if (value === undefined) unset.push(key);
      else set[key] = value;
    }
    dirty.current.clear();
    if (readOperator(doc, operatorID)) patchOperatorProperties(doc, operatorID, set, unset, origin);
  }, [doc, operatorID, origin]);

  // Pending edits are written when the panel goes away (or switches operator).
  useEffect(() => () => flush(), [flush]);

  const onFormChange = (data: IChangeEvent<Props>) => {
    if (lockedRef.current) return;
    const next: Props = data.formData ?? {};
    const prev = latest.current;
    for (const key of new Set([...Object.keys(prev), ...Object.keys(next)])) {
      if (canonicalJson(prev[key]) !== canonicalJson(next[key])) dirty.current.add(key);
    }
    commitLocal(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, PROPERTY_DEBOUNCE_MS);
  };

  // --- display name -------------------------------------------------------------------
  const remoteName = op?.customDisplayName ?? schema?.additionalMetadata.userFriendlyName ?? "";
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const commitName = () => {
    if (nameDraft === null) return;
    const value = nameDraft.trim();
    setNameDraft(null);
    if (!lockedRef.current && value && value !== remoteName && readOperator(doc, operatorID)) {
      setOperatorField(doc, operatorID, "customDisplayName", value, origin);
    }
  };

  if (!op) {
    return <Message title="This operator is no longer in the workflow." />;
  }
  if (!schema || !rjsfSchema || !uiSchema) {
    return <Message title="This operator type isn't available" detail={op.operatorType} />;
  }

  const md = schema.additionalMetadata;
  return (
    <aside className="flex h-full w-[320px] shrink-0 flex-col border-l border-line bg-sidebar text-ink">
      <header className="flex items-start gap-2.5 border-b border-line p-3">
        <img
          src={`/operator_images/${op.operatorType}.png`}
          alt=""
          draggable={false}
          className="mt-1 size-7 shrink-0 object-contain dark:[filter:invert(1)_hue-rotate(180deg)]"
          onError={e => {
            e.currentTarget.style.visibility = "hidden";
          }}
        />
        <div className="min-w-0 flex-1">
          <Input
            aria-label="Display name"
            value={nameDraft ?? remoteName}
            disabled={isReadOnly}
            onChange={e => setNameDraft(e.target.value)}
            onBlur={commitName}
            onKeyDown={e => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") setNameDraft(null);
            }}
            className="h-7 text-[13px] font-semibold"
          />
          <div className="mt-1 truncate text-[11px] text-ink-3">{op.operatorType}</div>
          {md.operatorDescription ? (
            <div className="mt-0.5 text-[11.5px] leading-snug text-ink-2">{md.operatorDescription}</div>
          ) : null}
        </div>
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close properties"
            className="cursor-pointer text-ink-3 hover:text-ink"
          >
            <X size={14} />
          </button>
        ) : null}
      </header>

      {locked ? (
        <div
          role="status"
          className="flex items-center gap-2 border-b border-line bg-lock-soft px-3 py-2 text-[12px] text-ink"
        >
          <Lock size={13} aria-hidden="true" className="shrink-0 text-lock" />
          <span className="min-w-0 flex-1 leading-snug">{`Texera is editing this operator — ${lockedBy}`}</span>
          {onBreakLock ? (
            <Button variant="outline" size="sm" onClick={onBreakLock} className="shrink-0">
              Break lock
            </Button>
          ) : null}
        </div>
      ) : null}

      <div className="tx-props flex-1 overflow-auto p-3">
        <Form
          schema={rjsfSchema}
          uiSchema={uiSchema}
          formData={form}
          validator={validator}
          liveValidate="onChange"
          disabled={isReadOnly}
          noHtml5Validate
          idPrefix="prop"
          onChange={onFormChange}
        >
          <></>
        </Form>
      </div>
    </aside>
  );
}

function Message({ title, detail }: { title: string; detail?: string }) {
  return (
    <aside className="flex h-full w-[320px] shrink-0 flex-col items-center justify-center gap-1 border-l border-line bg-sidebar p-6 text-center">
      <p className="text-[13px] font-medium text-ink">{title}</p>
      {detail ? <p className="text-[12px] text-ink-3">{detail}</p> : null}
    </aside>
  );
}

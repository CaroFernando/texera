import type { WidgetProps } from "@rjsf/utils";
import { ArrowLeft, FolderOpen, X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { type DatasetSummary, type DatasetVersion, datasetFilePath } from "@/lib/api/datasets";
import { errorMessage } from "../errors";
import { flattenFiles } from "./format";
import { useDatasetVersions, useDatasets, useVersionFileTree } from "./queries";

type Step =
  | { kind: "datasets" }
  | { kind: "versions"; dataset: DatasetSummary }
  | { kind: "files"; dataset: DatasetSummary; version: DatasetVersion };

function StepStatus({ children, failed = false }: { children: string; failed?: boolean }) {
  if (failed) {
    return (
      <p role="alert" className="text-[12.5px] text-err">
        {children}
      </p>
    );
  }
  return (
    <div className="flex items-center gap-2 py-4 text-[12.5px] text-ink-3">
      <Spinner label={children} /> {children}
    </div>
  );
}

function DatasetStep({ onPick }: { onPick: (dataset: DatasetSummary) => void }) {
  const datasets = useDatasets();
  if (datasets.isPending) return <StepStatus>Loading datasets…</StepStatus>;
  if (datasets.isError) {
    return (
      <StepStatus failed>{`Could not load datasets: ${errorMessage(datasets.error, "unknown error")}`}</StepStatus>
    );
  }
  if (datasets.data.length === 0) return <p className="py-4 text-[12.5px] text-ink-3">No datasets to choose from.</p>;
  return (
    <ul className="flex max-h-64 flex-col gap-0.5 overflow-auto">
      {datasets.data.map(dataset => (
        <li key={dataset.did}>
          <button
            type="button"
            onClick={() => onPick(dataset)}
            className="flex w-full flex-col rounded-md px-2 py-1.5 text-left hover:bg-ink/[0.06]"
          >
            <span className="truncate text-[13px] font-medium">{dataset.name}</span>
            <span className="truncate text-[12px] text-ink-3">{dataset.isOwner ? "You" : dataset.ownerEmail}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function VersionStep({ dataset, onPick }: { dataset: DatasetSummary; onPick: (version: DatasetVersion) => void }) {
  const versions = useDatasetVersions(dataset.did);
  if (versions.isPending) return <StepStatus>Loading versions…</StepStatus>;
  if (versions.isError) {
    return (
      <StepStatus failed>{`Could not load versions: ${errorMessage(versions.error, "unknown error")}`}</StepStatus>
    );
  }
  if (versions.data.length === 0) {
    return <p className="py-4 text-[12.5px] text-ink-3">{dataset.name} has no versions yet.</p>;
  }
  return (
    <ul className="flex max-h-64 flex-col gap-0.5 overflow-auto">
      {versions.data.map(version => (
        <li key={version.dvid}>
          <button
            type="button"
            onClick={() => onPick(version)}
            className="block w-full truncate rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-ink/[0.06]"
          >
            {version.name}
          </button>
        </li>
      ))}
    </ul>
  );
}

function FileStep({
  dataset,
  version,
  onPick,
}: {
  dataset: DatasetSummary;
  version: DatasetVersion;
  onPick: (path: string) => void;
}) {
  const tree = useVersionFileTree(dataset.did, version.dvid);
  if (tree.isPending) return <StepStatus>Loading files…</StepStatus>;
  if (tree.isError) {
    return <StepStatus failed>{`Could not load files: ${errorMessage(tree.error, "unknown error")}`}</StepStatus>;
  }
  const files = flattenFiles(tree.data);
  if (files.length === 0) return <p className="py-4 text-[12.5px] text-ink-3">This version has no files.</p>;
  return (
    <ul className="flex max-h-64 flex-col gap-0.5 overflow-auto">
      {files.map(file => (
        <li key={file.path}>
          <button
            type="button"
            title={file.path}
            onClick={() => onPick(datasetFilePath(dataset.ownerEmail, dataset.name, version.name, file.path))}
            className="block w-full truncate rounded-md px-2 py-1.5 text-left font-mono text-[12.5px] hover:bg-ink/[0.06]"
          >
            {file.path}
          </button>
        </li>
      ))}
    </ul>
  );
}

function PickerPopover({ onPick, onClose }: { onPick: (path: string) => void; onClose: () => void }) {
  const [step, setStep] = useState<Step>({ kind: "datasets" });
  const titleId = useId();

  // Document-level so Escape closes the picker even when focus sits on a button that a step replaced.
  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const back: Step | null =
    step.kind === "versions"
      ? { kind: "datasets" }
      : step.kind === "files"
        ? { kind: "versions", dataset: step.dataset }
        : null;
  const heading =
    step.kind === "datasets" ? "Choose a dataset" : step.kind === "versions" ? step.dataset.name : step.version.name;

  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      className="absolute left-0 top-full z-50 mt-1 flex w-[380px] max-w-[calc(100vw-2rem)] flex-col gap-2 rounded-lg border border-line bg-surface p-3 shadow-lg"
    >
      <div className="flex items-center gap-2">
        {back ? (
          <Button variant="ghost" size="icon" aria-label="Back" onClick={() => setStep(back)}>
            <ArrowLeft width={15} height={15} aria-hidden="true" />
          </Button>
        ) : null}
        <p id={titleId} className="min-w-0 flex-1 truncate text-[13px] font-semibold">
          {heading}
        </p>
        <Button variant="ghost" size="icon" aria-label="Close file picker" onClick={onClose}>
          <X width={15} height={15} aria-hidden="true" />
        </Button>
      </div>
      {step.kind === "datasets" ? <DatasetStep onPick={dataset => setStep({ kind: "versions", dataset })} /> : null}
      {step.kind === "versions" ? (
        <VersionStep
          dataset={step.dataset}
          onPick={version => setStep({ kind: "files", dataset: step.dataset, version })}
        />
      ) : null}
      {step.kind === "files" ? <FileStep dataset={step.dataset} version={step.version} onPick={onPick} /> : null}
    </div>
  );
}

export interface DatasetFilePickerProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
}

/**
 * A Texera path field for dataset files. The text box is the value (typing a path is allowed);
 * Browse opens dataset, then version, then file, and writes `/dataset/<owner>/<name>/<version>/<file>`.
 */
export function DatasetFilePicker({ id, value, onChange, disabled, placeholder }: DatasetFilePickerProps) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative flex items-center gap-1.5">
      <Input
        id={id}
        value={value}
        disabled={disabled}
        placeholder={placeholder ?? "/dataset/owner@example.com/name/version/file.csv"}
        onChange={e => onChange(e.target.value)}
      />
      <Button
        variant="outline"
        size="sm"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(current => !current)}
      >
        <FolderOpen width={13} height={13} aria-hidden="true" />
        Browse
      </Button>
      {open ? (
        <PickerPopover
          onPick={path => {
            onChange(path);
            setOpen(false);
          }}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </div>
  );
}

/** rjsf widget for `fileName` properties. */
export function DatasetFileWidget({ id, value, onChange, disabled, readonly, placeholder }: WidgetProps) {
  return (
    <DatasetFilePicker
      id={id}
      value={typeof value === "string" ? value : ""}
      disabled={disabled || readonly}
      placeholder={typeof placeholder === "string" ? placeholder : undefined}
      onChange={next => onChange(next === "" ? undefined : next)}
    />
  );
}

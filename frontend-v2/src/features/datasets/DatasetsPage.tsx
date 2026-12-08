import { FolderOpen, Plus, Upload, X } from "lucide-react";
import { type DragEvent, type FormEvent, type ReactNode, useId, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { AppShell } from "@/components/shell/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import type { DatasetFileNode, DatasetSummary, DatasetVersion } from "@/lib/api/datasets";
import { useSession } from "@/lib/session";
import { formatRelativeTime } from "@/features/workflows/format";
import { errorMessage } from "../errors";
import { formatBytes, flattenFiles } from "./format";
import { useCreateDataset, useCreateVersion, useDatasetVersions, useDatasets, useVersionFileTree } from "./queries";
import { type UploadItem, runUploadQueue } from "./upload-queue";

function Badge({ children }: { children: ReactNode }) {
  return (
    <span className="rounded-full border border-line px-2 py-0.5 text-[11px] font-medium text-ink-2">{children}</span>
  );
}

function ownerLabel(dataset: DatasetSummary): string {
  return dataset.isOwner ? "You" : dataset.ownerEmail;
}

function NewDatasetDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (did: number) => void }) {
  const create = useCreateDataset();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [isPublic, setIsPublic] = useState(false);
  const nameId = useId();
  const descId = useId();
  const publicId = useId();
  const trimmed = name.trim();

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (trimmed.length === 0 || create.isPending) return;
    create.mutate({ name: trimmed, description, isPublic }, { onSuccess: dataset => onCreated(dataset.did) });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/30 p-4" onMouseDown={onClose}>
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${nameId}-title`}
        className="flex w-full max-w-md flex-col gap-4 rounded-xl border border-line bg-surface p-5 shadow-xl"
        onMouseDown={e => e.stopPropagation()}
        onSubmit={onSubmit}
      >
        <div className="flex items-center justify-between">
          <h2 id={`${nameId}-title`} className="text-[15px] font-semibold">
            New dataset
          </h2>
          <Button variant="ghost" size="icon" aria-label="Close" onClick={onClose}>
            <X width={15} height={15} aria-hidden="true" />
          </Button>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={nameId} className="text-[12.5px] font-medium text-ink-2">
            Name
          </label>
          <Input id={nameId} value={name} onChange={e => setName(e.target.value)} autoFocus required />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={descId} className="text-[12.5px] font-medium text-ink-2">
            Description
          </label>
          <Input id={descId} value={description} onChange={e => setDescription(e.target.value)} />
        </div>
        <div className="flex items-center gap-2">
          <input id={publicId} type="checkbox" checked={isPublic} onChange={e => setIsPublic(e.target.checked)} />
          <label htmlFor={publicId} className="text-[13px]">
            Make public
          </label>
        </div>
        {create.isError ? (
          <p role="alert" className="text-[12.5px] text-err">
            Could not create dataset: {errorMessage(create.error, "unknown error")}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="md" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" size="md" disabled={trimmed.length === 0 || create.isPending}>
            Create dataset
          </Button>
        </div>
      </form>
    </div>
  );
}

function FileTree({ nodes }: { nodes: readonly DatasetFileNode[] }) {
  return (
    <ul className="flex flex-col gap-0.5 text-[13px]">
      {nodes.map(node =>
        node.type === "directory" ? (
          <li key={`d:${node.parentDir}/${node.name}`}>
            <details>
              <summary className="cursor-pointer py-0.5 text-ink-2 hover:text-ink">{node.name}/</summary>
              <div className="ml-3 border-l border-line pl-2">
                <FileTree nodes={node.children ?? []} />
              </div>
            </details>
          </li>
        ) : (
          <li key={`f:${node.parentDir}/${node.name}`} className="flex items-center justify-between gap-3 py-0.5">
            <span className="truncate">{node.name}</span>
            <span className="shrink-0 text-[12px] text-ink-3">{formatBytes(node.size)}</span>
          </li>
        ),
      )}
    </ul>
  );
}

function VersionFiles({ did, version }: { did: number; version: DatasetVersion }) {
  const tree = useVersionFileTree(did, version.dvid);
  if (tree.isPending) {
    return (
      <div className="flex items-center gap-2 text-[13px] text-ink-3">
        <Spinner label="Loading files" /> Loading files…
      </div>
    );
  }
  if (tree.isError) {
    return (
      <p role="alert" className="text-[12.5px] text-err">
        Could not load files: {errorMessage(tree.error, "unknown error")}
      </p>
    );
  }
  if (tree.data.length === 0) {
    return <p className="text-[13px] text-ink-3">This version has no files.</p>;
  }
  const count = flattenFiles(tree.data).length;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-[12px] text-ink-3">{count} files</p>
      <FileTree nodes={tree.data} />
    </div>
  );
}

function UploadPanel({
  dataset,
  onStart,
  items,
}: {
  dataset: DatasetSummary;
  onStart: (files: File[]) => void;
  items: UploadItem[];
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    const files = Array.from(event.dataTransfer.files);
    if (files.length > 0) onStart(files);
  }

  return (
    <section aria-label="Upload files" className="flex flex-col gap-3">
      <div
        onDragOver={e => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={`flex flex-col items-center gap-2 rounded-xl border border-dashed px-4 py-6 text-center ${
          dragging ? "border-agent bg-agent-soft" : "border-line-strong"
        }`}
      >
        <p className="text-[13px] text-ink-2">Drop files here to upload them to the working draft of {dataset.name}</p>
        <Button variant="outline" size="sm" onClick={() => inputRef.current?.click()}>
          <Upload width={13} height={13} aria-hidden="true" />
          Choose files
        </Button>
        <input
          ref={inputRef}
          type="file"
          multiple
          className="hidden"
          aria-label="Choose files to upload"
          onChange={e => {
            const files = Array.from(e.target.files ?? []);
            if (files.length > 0) onStart(files);
            e.target.value = "";
          }}
        />
        <p className="text-[12px] text-ink-3">Uploads become versioned when you create a version.</p>
      </div>
      {items.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {items.map(item => (
            <li key={item.id} className="flex flex-col gap-1 rounded-lg border border-line bg-surface px-3 py-2">
              <div className="flex items-center justify-between gap-3 text-[13px]">
                <span className="truncate">{item.name}</span>
                <span className="shrink-0 text-[12px] text-ink-3">
                  {item.status === "error"
                    ? "Failed"
                    : item.status === "done"
                      ? "Done"
                      : item.status === "queued"
                        ? "Queued"
                        : `${item.progress}%`}
                </span>
              </div>
              <div
                role="progressbar"
                aria-label={`Upload progress for ${item.name}`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={item.progress}
                className="h-1 overflow-hidden rounded-full bg-line"
              >
                <div
                  className={`h-full transition-[width] ${item.status === "error" ? "bg-err" : "bg-agent"}`}
                  style={{ width: `${item.progress}%` }}
                />
              </div>
              {item.error ? (
                <p role="alert" className="text-[12px] text-err">
                  {item.name}: {item.error}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function DatasetDetail({ dataset, onBack }: { dataset: DatasetSummary; onBack: () => void }) {
  const versions = useDatasetVersions(dataset.did);
  const createVersion = useCreateVersion(dataset.did);
  const [selectedDvid, setSelectedDvid] = useState<number | null>(null);
  const [versionName, setVersionName] = useState("");
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const nextUploadId = useRef(0);
  const versionInputId = useId();
  const [now] = useState(() => Date.now());

  const list = versions.data ?? [];
  const selected = list.find(v => v.dvid === selectedDvid) ?? list[0] ?? null;

  function startUploads(files: File[]) {
    const entries = files.map(file => {
      nextUploadId.current += 1;
      return { id: `up-${nextUploadId.current}`, file };
    });
    setUploads(prev => [
      ...prev,
      ...entries.map(({ id, file }) => ({
        id,
        name: file.name,
        size: file.size,
        status: "queued" as const,
        progress: 0,
        error: null,
      })),
    ]);
    const update = (id: string, patch: Partial<UploadItem>) =>
      setUploads(prev => prev.map(item => (item.id === id ? { ...item, ...patch } : item)));
    void runUploadQueue({ did: dataset.did, ownerEmail: dataset.ownerEmail, name: dataset.name }, entries, update);
  }

  function onCreateVersion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = versionName.trim();
    if (name.length === 0 || createVersion.isPending) return;
    createVersion.mutate(name, {
      onSuccess: version => {
        setVersionName("");
        setSelectedDvid(version.dvid);
      },
    });
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="ghost" size="sm" onClick={onBack}>
          ← All datasets
        </Button>
        <h2 className="text-[18px] font-semibold">{dataset.name}</h2>
        <Badge>{dataset.isPublic ? "Public" : "Private"}</Badge>
        <span className="text-[12.5px] text-ink-3">{ownerLabel(dataset)}</span>
      </div>
      {dataset.description ? <p className="text-[13px] text-ink-2">{dataset.description}</p> : null}

      <div className="grid grid-cols-1 gap-6 md:grid-cols-[260px_minmax(0,1fr)]">
        <section aria-label="Versions" className="flex flex-col gap-3">
          <h3 className="text-[13px] font-semibold">Versions</h3>
          {versions.isPending ? (
            <div className="flex items-center gap-2 text-[13px] text-ink-3">
              <Spinner label="Loading versions" /> Loading versions…
            </div>
          ) : versions.isError ? (
            <p role="alert" className="text-[12.5px] text-err">
              Could not load versions: {errorMessage(versions.error, "unknown error")}
            </p>
          ) : list.length === 0 ? (
            <p className="text-[13px] text-ink-3">No versions yet. Upload files, then create a version.</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {list.map(version => (
                <li key={version.dvid}>
                  <button
                    type="button"
                    aria-pressed={selected?.dvid === version.dvid}
                    onClick={() => setSelectedDvid(version.dvid)}
                    className={`flex w-full flex-col rounded-md px-2.5 py-1.5 text-left ${
                      selected?.dvid === version.dvid ? "bg-agent-soft text-ink" : "text-ink-2 hover:bg-ink/[0.06]"
                    }`}
                  >
                    <span className="truncate text-[13px] font-medium">{version.name}</span>
                    <span className="text-[12px] text-ink-3">{formatRelativeTime(version.creationTime, now)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {dataset.canWrite ? (
            <form onSubmit={onCreateVersion} className="flex flex-col gap-2 border-t border-line pt-3">
              <label htmlFor={versionInputId} className="text-[12.5px] font-medium text-ink-2">
                Version name
              </label>
              <Input id={versionInputId} value={versionName} onChange={e => setVersionName(e.target.value)} />
              <Button
                type="submit"
                variant="primary"
                size="md"
                disabled={versionName.trim().length === 0 || createVersion.isPending}
              >
                Create version
              </Button>
              {createVersion.isError ? (
                <p role="alert" className="text-[12.5px] text-err">
                  Could not create version: {errorMessage(createVersion.error, "unknown error")}
                </p>
              ) : null}
            </form>
          ) : null}
        </section>

        <div className="flex min-w-0 flex-col gap-6">
          <section aria-label="Files" className="flex flex-col gap-3">
            <h3 className="text-[13px] font-semibold">Files{selected ? ` in ${selected.name}` : ""}</h3>
            {selected ? (
              <VersionFiles did={dataset.did} version={selected} />
            ) : (
              <p className="text-[13px] text-ink-3">Create a version to browse its files.</p>
            )}
          </section>

          {dataset.canWrite ? <UploadPanel dataset={dataset} onStart={startUploads} items={uploads} /> : null}
        </div>
      </div>
    </div>
  );
}

export function DatasetsPage() {
  const navigate = useNavigate();
  const user = useSession(s => s.user);
  const datasets = useDatasets();
  const [selectedDid, setSelectedDid] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [now] = useState(() => Date.now());

  const all = datasets.data ?? [];
  const selected = all.find(d => d.did === selectedDid) ?? null;

  function onLogout() {
    useSession.getState().signOut();
    navigate("/login", { replace: true });
  }

  let body: ReactNode;
  if (selected) {
    body = <DatasetDetail key={selected.did} dataset={selected} onBack={() => setSelectedDid(null)} />;
  } else if (datasets.isPending) {
    body = (
      <div className="flex items-center justify-center gap-2 py-16 text-[13px] text-ink-3">
        <Spinner label="Loading datasets" /> Loading datasets…
      </div>
    );
  } else if (datasets.isError) {
    body = (
      <div className="flex flex-col items-start gap-3 rounded-lg border border-err/30 bg-err/5 p-4">
        <p role="alert" className="text-[13px] text-err">
          Could not load datasets: {errorMessage(datasets.error, "unknown error")}
        </p>
        <Button variant="outline" size="sm" onClick={() => void datasets.refetch()}>
          Retry
        </Button>
      </div>
    );
  } else if (all.length === 0) {
    body = (
      <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-line-strong py-16">
        <FolderOpen width={22} height={22} aria-hidden="true" className="text-ink-3" />
        <p className="text-[14px] font-medium">No datasets yet</p>
        <p className="text-[12.5px] text-ink-3">Create a dataset, upload files and publish a version.</p>
        <Button variant="primary" size="md" onClick={() => setCreating(true)}>
          <Plus width={14} height={14} aria-hidden="true" />
          New dataset
        </Button>
      </div>
    );
  } else {
    body = (
      <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
        {all.map(dataset => (
          <li key={dataset.did} className="flex items-center gap-4 px-4 py-3">
            <div className="min-w-0 flex-1">
              <button
                type="button"
                onClick={() => setSelectedDid(dataset.did)}
                className="block truncate text-left text-[13.5px] font-medium text-ink hover:text-agent hover:underline"
              >
                {dataset.name}
              </button>
              {dataset.description ? <p className="truncate text-[12px] text-ink-3">{dataset.description}</p> : null}
            </div>
            <span className="hidden w-40 truncate text-[12.5px] text-ink-2 sm:block">{ownerLabel(dataset)}</span>
            <span className="hidden w-20 text-right text-[12.5px] text-ink-3 md:block">
              {formatBytes(dataset.size)}
            </span>
            <span className="w-16 text-center">
              <Badge>{dataset.isPublic ? "Public" : "Private"}</Badge>
            </span>
            <span className="hidden w-28 text-right text-[12.5px] text-ink-3 lg:block">
              {formatRelativeTime(dataset.creationTime, now)}
            </span>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <AppShell
      title="Datasets"
      user={user ? { name: user.name || user.email || "Texera user", email: user.email } : null}
      onLogout={onLogout}
    >
      <div className="mx-auto flex max-w-5xl flex-col gap-5 px-6 py-8">
        {selected ? null : (
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-[20px] font-semibold">Datasets</h1>
            {datasets.data ? <span className="text-[13px] text-ink-3">{all.length}</span> : null}
            <div className="ml-auto">
              <Button variant="primary" size="md" onClick={() => setCreating(true)}>
                <Plus width={14} height={14} aria-hidden="true" />
                New dataset
              </Button>
            </div>
          </div>
        )}
        {body}
      </div>
      {creating ? (
        <NewDatasetDialog
          onClose={() => setCreating(false)}
          onCreated={did => {
            setCreating(false);
            setSelectedDid(did);
          }}
        />
      ) : null}
    </AppShell>
  );
}

import { z } from "zod";
import { getToken, useSession } from "../session";
import { ApiError, apiFetch } from "./client";

/** Files up to this size use the single-request upload endpoint; larger files use multipart. */
export const SINGLE_UPLOAD_MAX_BYTES = 20 * 1024 * 1024;
/** Part size for multipart uploads (S3 minimum for every part but the last). */
export const MULTIPART_PART_BYTES = 5 * 1024 * 1024;

/** A dataset as the dashboard list shows it. `canWrite` is owner or WRITE grant. */
export interface DatasetSummary {
  did: number;
  name: string;
  description: string;
  isPublic: boolean;
  ownerEmail: string;
  isOwner: boolean;
  canWrite: boolean;
  /** Repository size in bytes; the backend reports 0 for datasets the user owns or is granted. */
  size: number;
  creationTime: number | null;
}

export interface DatasetVersion {
  dvid: number;
  did: number;
  name: string;
  creationTime: number | null;
}

/** A node of a version's file tree. `children` is set for directories. */
export interface DatasetFileNode {
  name: string;
  type: "file" | "directory";
  parentDir: string;
  ownerEmail?: string;
  size?: number | null;
  children?: DatasetFileNode[];
}

/** The minimum a file upload needs to address a dataset: multipart endpoints key on owner and name. */
export interface DatasetTarget {
  did: number;
  ownerEmail: string;
  name: string;
}

const DatasetRecordSchema = z.object({
  did: z.number(),
  name: z.string(),
  description: z.string().nullish(),
  isPublic: z.boolean(),
  creationTime: z.number().nullish(),
});

const DashboardDatasetSchema = z.object({
  dataset: DatasetRecordSchema,
  ownerEmail: z.string(),
  accessPrivilege: z.string(),
  isOwner: z.boolean(),
  size: z.number().nullish(),
});

const DatasetVersionSchema = z.object({
  dvid: z.number(),
  did: z.number(),
  name: z.string(),
  creationTime: z.number().nullish(),
});

const DashboardDatasetVersionSchema = z.object({ datasetVersion: DatasetVersionSchema });

const MultipartInitSchema = z.object({
  missingParts: z.array(z.number()),
  completedPartsCount: z.number(),
});

type DashboardDataset = z.infer<typeof DashboardDatasetSchema>;
type DatasetVersionRecord = z.infer<typeof DatasetVersionSchema>;

function toSummary(row: DashboardDataset): DatasetSummary {
  return {
    did: row.dataset.did,
    name: row.dataset.name,
    description: row.dataset.description ?? "",
    isPublic: row.dataset.isPublic,
    ownerEmail: row.ownerEmail,
    isOwner: row.isOwner,
    canWrite: row.isOwner || row.accessPrivilege === "WRITE",
    size: row.size ?? 0,
    creationTime: row.dataset.creationTime ?? null,
  };
}

function toVersion(row: DatasetVersionRecord): DatasetVersion {
  return { dvid: row.dvid, did: row.did, name: row.name, creationTime: row.creationTime ?? null };
}

/** Query string with each value sent as given; callers pre-encode file paths the way the backend expects. */
function query(params: Record<string, string | number | boolean>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) search.set(key, String(value));
  return `?${search.toString()}`;
}

/**
 * Backend file paths travel encoded: the file-service decodes `filePath` itself, so the wire
 * value is `encodeURIComponent(filePath)` (the same double encoding the Angular client sends).
 */
function encodedPath(filePath: string): string {
  return encodeURIComponent(filePath);
}

function messageFrom(text: string, res: Response): string {
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed === "object" && parsed !== null && "message" in parsed) {
      const message = (parsed as { message: unknown }).message;
      if (typeof message === "string" && message.length > 0) return message;
    }
  } catch {
    // Not JSON: fall through to the raw text.
  }
  return text.trim() || res.statusText || `Request failed with status ${res.status}`;
}

/**
 * Raw request for bodies apiFetch cannot send (octet-stream chunks, text/plain). Same auth and
 * 401 handling as apiFetch. Returns the parsed JSON body, or undefined for an empty or non-JSON body.
 */
async function sendRaw(path: string, method: string, body: BodyInit, contentType: string): Promise<unknown> {
  const token = getToken();
  const headers: Record<string, string> = { Accept: "application/json", "Content-Type": contentType };
  if (token) headers.Authorization = `Bearer ${token}`;

  let res: Response;
  try {
    res = await fetch(path, { method, headers, body });
  } catch {
    throw new ApiError(0, "Could not reach the server", "network_error");
  }
  const text = await res.text();
  if (res.status === 401 && getToken() === token) useSession.getState().signOut();
  if (!res.ok) throw new ApiError(res.status, messageFrom(text, res));
  try {
    return text.length > 0 ? (JSON.parse(text) as unknown) : undefined;
  } catch {
    return undefined;
  }
}

export async function listDatasets(): Promise<DatasetSummary[]> {
  const rows = await apiFetch<DashboardDataset[]>("/api/dataset/list", { schema: z.array(DashboardDatasetSchema) });
  return rows.map(toSummary).sort((a, b) => (b.creationTime ?? 0) - (a.creationTime ?? 0));
}

export interface CreateDatasetInput {
  name: string;
  description?: string;
  isPublic: boolean;
  isDownloadable?: boolean;
}

export async function createDataset(input: CreateDatasetInput): Promise<DatasetSummary> {
  const row = await apiFetch<DashboardDataset>("/api/dataset/create", {
    method: "POST",
    body: {
      datasetName: input.name.trim(),
      datasetDescription: input.description ?? "",
      isDatasetPublic: input.isPublic,
      isDatasetDownloadable: input.isDownloadable ?? false,
    },
    schema: DashboardDatasetSchema,
  });
  return toSummary(row);
}

/** Newest first, as the backend returns them. */
export async function listVersions(did: number): Promise<DatasetVersion[]> {
  const rows = await apiFetch<DatasetVersionRecord[]>(`/api/dataset/${did}/version/list`, {
    schema: z.array(DatasetVersionSchema),
  });
  return rows.map(toVersion);
}

/** Commits the working draft as a new version. Uploaded files are published by this call. */
export async function createVersion(did: number, name: string): Promise<DatasetVersion> {
  const raw = await sendRaw(`/api/dataset/${did}/version/create`, "POST", name.trim(), "text/plain");
  const parsed = DashboardDatasetVersionSchema.safeParse(raw);
  if (!parsed.success) throw new ApiError(0, "Unexpected response from version create", "invalid_response");
  return toVersion(parsed.data.datasetVersion);
}

/** Root nodes of one version; directories carry `children` as the backend builds them. */
export async function versionFileTree(did: number, dvid: number): Promise<DatasetFileNode[]> {
  const res = await apiFetch<{ fileNodes: DatasetFileNode[]; size: number }>(
    `/api/dataset/${did}/version/${dvid}/rootFileNodes`,
  );
  return res.fileNodes;
}

/**
 * Uploads one file into the dataset's working draft at `filePath` (relative to the draft root).
 * Files up to SINGLE_UPLOAD_MAX_BYTES go in one request; larger files use multipart with
 * MULTIPART_PART_BYTES parts, sent one at a time and resumed from the parts the server reports missing.
 * `onProgress` receives a fraction from 0 to 1.
 */
export async function uploadFile(
  target: DatasetTarget,
  filePath: string,
  file: Blob,
  onProgress?: (fraction: number) => void,
): Promise<void> {
  if (file.size <= SINGLE_UPLOAD_MAX_BYTES) {
    onProgress?.(0);
    await sendRaw(
      `/api/dataset/${target.did}/upload${query({ filePath: encodedPath(filePath) })}`,
      "POST",
      file,
      "application/octet-stream",
    );
    onProgress?.(1);
    return;
  }

  const owner = { ownerEmail: target.ownerEmail, datasetName: target.name, filePath: encodedPath(filePath) };
  const partCount = Math.ceil(file.size / MULTIPART_PART_BYTES);

  const { missingParts, completedPartsCount } = await apiFetch<z.infer<typeof MultipartInitSchema>>(
    `/api/dataset/multipart-upload${query({
      type: "init",
      ...owner,
      fileSizeBytes: file.size,
      partSizeBytes: MULTIPART_PART_BYTES,
      restart: false,
    })}`,
    { method: "POST", body: {}, schema: MultipartInitSchema },
  );
  let done = completedPartsCount;
  onProgress?.(done / partCount);

  try {
    for (const partNumber of missingParts) {
      const start = (partNumber - 1) * MULTIPART_PART_BYTES;
      const chunk = file.slice(start, Math.min(start + MULTIPART_PART_BYTES, file.size));
      await sendRaw(
        `/api/dataset/multipart-upload/part${query({ ...owner, partNumber })}`,
        "POST",
        chunk,
        "application/octet-stream",
      );
      done += 1;
      onProgress?.(done / partCount);
    }
    await apiFetch<unknown>(`/api/dataset/multipart-upload${query({ type: "finish", ...owner })}`, {
      method: "POST",
      body: {},
    });
  } catch (error) {
    // Best effort: release the server-side session so a retry starts clean.
    await apiFetch<unknown>(`/api/dataset/multipart-upload${query({ type: "abort", ...owner })}`, {
      method: "POST",
      body: {},
    }).catch(() => undefined);
    throw error;
  }
  onProgress?.(1);
}

/**
 * The Texera path an operator's `fileName` takes for a dataset file:
 * `/dataset/<ownerEmail>/<datasetName>/<versionName>/<filePath>` (see FileResolver.scala).
 */
export function datasetFilePath(
  ownerEmail: string,
  datasetName: string,
  versionName: string,
  filePath: string,
): string {
  return `/dataset/${ownerEmail}/${datasetName}/${versionName}/${filePath.replace(/^\/+/, "")}`;
}

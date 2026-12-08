import { type DatasetTarget, uploadFile } from "@/lib/api/datasets";
import { errorMessage } from "../errors";

export type UploadStatus = "queued" | "uploading" | "done" | "error";

export interface UploadItem {
  id: string;
  name: string;
  size: number;
  status: UploadStatus;
  /** 0 to 100. */
  progress: number;
  error: string | null;
}

export interface UploadEntry {
  id: string;
  file: File;
}

/**
 * Uploads the entries one at a time into the dataset's working draft. A failure marks that item
 * and the queue moves on. `update` receives every status and progress change.
 */
export async function runUploadQueue(
  target: DatasetTarget,
  entries: readonly UploadEntry[],
  update: (id: string, patch: Partial<UploadItem>) => void,
): Promise<void> {
  for (const { id, file } of entries) {
    update(id, { status: "uploading", progress: 0, error: null });
    try {
      await uploadFile(target, file.name, file, fraction => update(id, { progress: Math.round(fraction * 100) }));
      update(id, { status: "done", progress: 100 });
    } catch (error) {
      update(id, { status: "error", error: errorMessage(error, "Upload failed") });
    }
  }
}

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/query";
import { cloneVersion, getVersion, listVersions, restoreVersion } from "@/lib/api/versions";

/** Query key of a workflow's saved versions. */
export const versionsKey = (wid: number) => ["versions", wid] as const;
/** Query key of one version's content. */
export const versionContentKey = (wid: number, vid: number) => ["version-content", wid, vid] as const;

export function useVersions(wid: number) {
  return useQuery({ queryKey: versionsKey(wid), queryFn: () => listVersions(wid) });
}

/** The content of a version. Disabled while no version is selected. */
export function useVersionContent(wid: number, vid: number | null) {
  return useQuery({
    queryKey: versionContentKey(wid, vid ?? -1),
    queryFn: () => getVersion(wid, vid as number),
    enabled: vid !== null,
  });
}

/** Makes a version the current workflow content, then refreshes the version list. */
export function useRestoreVersion(wid: number) {
  const queryClient = useQueryClient();
  return useMutation<void, Error, number>({
    mutationFn: vid => restoreVersion(wid, vid),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: versionsKey(wid) }),
  });
}

/** Copies a version into a new workflow and refreshes the workflow list. Resolves to the new workflow id. */
export function useCloneVersion() {
  const queryClient = useQueryClient();
  return useMutation<number, Error, { vid: number; displayedVersionId?: number }>({
    mutationFn: ({ vid, displayedVersionId }) => cloneVersion(vid, displayedVersionId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.workflows }),
  });
}

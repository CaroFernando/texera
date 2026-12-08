import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  type CreateDatasetInput,
  createDataset,
  createVersion,
  listDatasets,
  listVersions,
  versionFileTree,
} from "@/lib/api/datasets";

export const datasetKeys = {
  list: ["datasets", "list"] as const,
  versions: (did: number) => ["datasets", did, "versions"] as const,
  tree: (did: number, dvid: number) => ["datasets", did, "versions", dvid, "tree"] as const,
};

export function useDatasets() {
  return useQuery({ queryKey: datasetKeys.list, queryFn: listDatasets });
}

export function useDatasetVersions(did: number) {
  return useQuery({ queryKey: datasetKeys.versions(did), queryFn: () => listVersions(did) });
}

export function useVersionFileTree(did: number, dvid: number) {
  return useQuery({ queryKey: datasetKeys.tree(did, dvid), queryFn: () => versionFileTree(did, dvid) });
}

export function useCreateDataset() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateDatasetInput) => createDataset(input),
    onSuccess: () => invalidateDatasets(queryClient),
  });
}

export function useCreateVersion(did: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => createVersion(did, name),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: datasetKeys.versions(did) }),
  });
}

function invalidateDatasets(queryClient: QueryClient) {
  return queryClient.invalidateQueries({ queryKey: datasetKeys.list });
}

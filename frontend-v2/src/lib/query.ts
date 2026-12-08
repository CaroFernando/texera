/**
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

import { QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { WorkflowSummary } from "@texera-v2/protocol";
import { ApiError } from "./api/client";
import { getOperatorMetadata } from "./api/metadata";
import { createWorkflow, deleteWorkflow, listWorkflows } from "./api/workflows";

export const queryKeys = {
  workflows: ["workflows"] as const,
  health: ["v2", "health"] as const,
  me: ["v2", "me"] as const,
  operatorMetadata: ["operatorMetadata"] as const,
  // Chat data. The bare prefixes (channels, comments, threads, chatLists) let realtime updates patch every cached variant.
  chatLists: ["v2", "chats"] as const,
  chats: (wid: number) => ["v2", "chats", wid] as const,
  channels: ["v2", "channel"] as const,
  channel: (chatId: string) => ["v2", "channel", chatId] as const,
  threads: ["v2", "thread"] as const,
  thread: (rootId: string) => ["v2", "thread", rootId] as const,
  commentLists: ["v2", "comments"] as const,
  comments: (chatId: string) => ["v2", "comments", chatId] as const,
  members: (wid: number) => ["v2", "members", wid] as const,
};

function isClientError(error: unknown): boolean {
  return error instanceof ApiError && error.status >= 400 && error.status < 500;
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        refetchOnWindowFocus: false,
        // failureCount is 1 after the first failure, so `<= 1` allows exactly one retry.
        retry: (failureCount, error) => !isClientError(error) && failureCount <= 1,
      },
    },
  });
}

export function useWorkflows() {
  return useQuery({ queryKey: queryKeys.workflows, queryFn: listWorkflows });
}

export function useCreateWorkflow() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (name?: string) => createWorkflow(name),
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.workflows }),
  });
}

export function useDeleteWorkflow() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (wid: number) => deleteWorkflow(wid),
    onMutate: async (wid: number) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.workflows });
      const previous = queryClient.getQueryData<WorkflowSummary[]>(queryKeys.workflows);
      queryClient.setQueryData<WorkflowSummary[]>(queryKeys.workflows, old => old?.filter(w => w.wid !== wid));
      return { previous };
    },
    onError: (_error, _wid, context) => {
      if (context?.previous !== undefined) {
        queryClient.setQueryData(queryKeys.workflows, context.previous);
      }
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.workflows }),
  });
}

/** Operator catalog. Texera serves it statically per build, so it never goes stale during a session. */
export function useOperatorMetadata() {
  return useQuery({
    queryKey: queryKeys.operatorMetadata,
    queryFn: getOperatorMetadata,
    staleTime: Infinity,
  });
}

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Annotation, AutonomySettings, Proposal } from "@texera-v2/protocol";
import {
  AgentConflictError,
  acceptProposal,
  breakLock,
  getAgentState,
  keepProposal,
  rejectProposal,
  resolveAnnotation,
  revertProposal,
  updateAgentSettings,
  type AcceptResult,
} from "@/lib/api/agent-state";
import { agentStateKey, putAnnotation, putProposal, removeLock, updateAgentState } from "./state";

export function useWorkflowAgentState(wid: number) {
  return useQuery({ queryKey: agentStateKey(wid), queryFn: () => getAgentState(wid) });
}

/** Accepts a proposal. A stale proposal (409) is stored in the cache, so the card shows the conflict. */
export function useAcceptProposal() {
  const queryClient = useQueryClient();
  return useMutation<AcceptResult, Error, string>({
    mutationFn: id => acceptProposal(id),
    onSuccess: result => updateAgentState(queryClient, result.proposal.wid, s => putProposal(s, result.proposal)),
    onError: error => {
      if (error instanceof AgentConflictError) {
        const stale: Proposal = error.body.proposal;
        updateAgentState(queryClient, stale.wid, s => putProposal(s, stale));
      }
    },
  });
}

function useProposalDecision(call: (id: string) => Promise<Proposal>) {
  const queryClient = useQueryClient();
  return useMutation<Proposal, Error, string>({
    mutationFn: call,
    onSuccess: proposal => updateAgentState(queryClient, proposal.wid, s => putProposal(s, proposal)),
  });
}

export function useRejectProposal() {
  return useProposalDecision(rejectProposal);
}

/** Reverts an applied proposal. A 409 error carries `body.conflicts` for the UI to show. */
export function useRevertProposal() {
  return useProposalDecision(revertProposal);
}

export function useKeepProposal() {
  return useProposalDecision(keepProposal);
}

/** Releases an operator's lock. */
export function useBreakLock(wid: number) {
  const queryClient = useQueryClient();
  return useMutation<void, Error, string>({
    mutationFn: operatorId => breakLock(wid, operatorId),
    onSuccess: (_data, operatorId) => updateAgentState(queryClient, wid, s => removeLock(s, operatorId)),
  });
}

export function useResolveAnnotation() {
  const queryClient = useQueryClient();
  return useMutation<Annotation, Error, string>({
    mutationFn: id => resolveAnnotation(id),
    onSuccess: annotation => updateAgentState(queryClient, annotation.wid, s => putAnnotation(s, annotation)),
  });
}

export function useUpdateAgentSettings(wid: number) {
  const queryClient = useQueryClient();
  return useMutation<AutonomySettings, Error, Partial<AutonomySettings>>({
    mutationFn: patch => updateAgentSettings(wid, patch),
    onSuccess: settings => updateAgentState(queryClient, wid, s => ({ ...s, settings })),
  });
}

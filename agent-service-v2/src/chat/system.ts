import { chatTopic, type ServerFrame } from "@texera-v2/protocol";
import type { EventHub } from "../events/hub";
import { toMessageDto } from "./service";
import type { ChatRepo } from "./repo";

/** What the proposals module writes into chats. */
export interface ProposalChatPort {
  /** Posts a channel message authored by the system (e.g. "Ana accepted Texera's proposal #4"). */
  postSystem(chatId: string, text: string): Promise<void>;
  /** Sets agentMeta.proposalId on an agent reply so the reply shows the proposal card. */
  attachProposal(messageId: string, proposalId: string): Promise<void>;
}

export function createProposalChatPort(deps: { repo: ChatRepo; hub: EventHub; now?: () => Date }): ProposalChatPort {
  const { repo, hub } = deps;
  const now = deps.now ?? (() => new Date());

  return {
    async postSystem(chatId, text) {
      const { message: row } = await repo.insertMessage({
        chatId,
        clientMessageId: null,
        authorKind: "system",
        authorUid: null,
        authorName: null,
        authorHandle: null,
        parts: [{ type: "text", text }],
        threadRootId: null,
        anchorOperatorId: null,
        anchorLabel: null,
        alsoToChannel: false,
        context: null,
        createdAt: now(),
      });
      const frame: ServerFrame = {
        type: "message.created",
        topic: chatTopic(chatId),
        message: toMessageDto(row, undefined, undefined),
      };
      hub.publish(chatTopic(chatId), frame);
    },

    async attachProposal(messageId, proposalId) {
      const row = await repo.getMessage(messageId);
      if (!row?.agentMeta) return;
      const updated = await repo.updateAgentMessage(messageId, {
        agentMeta: { ...row.agentMeta, proposalId },
      });
      const [stats, reactions] = await Promise.all([repo.replyStats([updated.id]), repo.reactions([updated.id])]);
      hub.publish(chatTopic(updated.chatId), {
        type: "message.updated",
        topic: chatTopic(updated.chatId),
        message: toMessageDto(updated, stats.get(updated.id), reactions.get(updated.id)),
      });
    },
  };
}

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { chatTopic, workflowTopic } from "@texera-v2/protocol";
import { createEventSocket, eventsUrl, type EventSocket, type EventStatus } from "@/lib/events";
import { getToken, useSession } from "@/lib/session";
import { queryKeys } from "@/lib/query";
import {
  agentStateKey,
  applyRunFrame,
  applyWorkflowFrame,
  isRunFrame,
  isWorkflowFrame,
  runsKey,
} from "../workflow-state";
import { applyFrame } from "./cache";
import { followUpListsKey } from "./followups-cache";

/** How long a typing indicator stays visible without a new typing frame. */
export const TYPING_TTL_MS = 5_000;

/** Invalidates the caches that live events patch, so events missed while disconnected are fetched again. */
function refetchAfterReconnect(queryClient: QueryClient, wid: number): void {
  void queryClient.invalidateQueries({ queryKey: queryKeys.chatLists });
  void queryClient.invalidateQueries({ queryKey: queryKeys.channels });
  void queryClient.invalidateQueries({ queryKey: queryKeys.commentLists });
  void queryClient.invalidateQueries({ queryKey: queryKeys.threads });
  void queryClient.invalidateQueries({ queryKey: queryKeys.members(wid) });
  void queryClient.invalidateQueries({ queryKey: followUpListsKey });
  void queryClient.invalidateQueries({ queryKey: agentStateKey(wid) });
  void queryClient.invalidateQueries({ queryKey: runsKey(wid) });
}

export interface TypingUser {
  uid: number;
  name: string;
  threadRootId: string | null;
}

export interface UseChatEventsOptions {
  wid: number;
  /** Chats whose channel and comment updates should be live. */
  chatIds: string[];
  /** Chat on screen; its unread count is not bumped. */
  activeChatId: string | null;
}

interface TypingEntry extends TypingUser {
  chatId: string;
}

/**
 * Live updates for one workflow: one socket per mounted workspace, subscribed to the workflow topic
 * and to each chat topic. Server frames update the query caches; typing frames drive `typing`.
 */
export function useChatEvents({ wid, chatIds, activeChatId }: UseChatEventsOptions) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<EventStatus>("connecting");
  const [entries, setEntries] = useState<Record<string, TypingEntry>>({});

  const activeRef = useRef(activeChatId);
  const socketRef = useRef<EventSocket | null>(null);
  const subscribedRef = useRef<Set<string>>(new Set());

  // A stable key so that a new array with the same ids does not resubscribe.
  const chatKey = JSON.stringify([...new Set(chatIds)].sort());

  useEffect(() => {
    activeRef.current = activeChatId;
  }, [activeChatId]);

  // Socket lifecycle: one per mounted workspace.
  useEffect(() => {
    const timers = new Map<string, ReturnType<typeof setTimeout>>();

    const handleTyping = (frame: {
      chatId: string;
      threadRootId: string | null;
      user: { uid: number; name: string };
    }) => {
      if (frame.user.uid === useSession.getState().user?.uid) return;
      const key = `${frame.chatId}|${frame.threadRootId ?? ""}|${frame.user.uid}`;
      const previous = timers.get(key);
      if (previous !== undefined) clearTimeout(previous);
      timers.set(
        key,
        setTimeout(() => {
          timers.delete(key);
          setEntries(prev => {
            const next = { ...prev };
            delete next[key];
            return next;
          });
        }, TYPING_TTL_MS),
      );
      setEntries(prev => ({
        ...prev,
        [key]: {
          chatId: frame.chatId,
          uid: frame.user.uid,
          name: frame.user.name,
          threadRootId: frame.threadRootId,
        },
      }));
    };

    let hasOpened = false;
    const socket = createEventSocket({
      url: eventsUrl(),
      getToken,
      onStatus: next => {
        if (next === "open") {
          // Events sent while disconnected were lost: refetch what the socket normally patches.
          if (hasOpened) refetchAfterReconnect(queryClient, wid);
          hasOpened = true;
        }
        setStatus(next);
      },
      onFrame: frame => {
        if (frame.type === "typing") {
          handleTyping(frame);
          return;
        }
        if (isRunFrame(frame)) {
          applyRunFrame(queryClient, frame);
          return;
        }
        if (isWorkflowFrame(frame)) {
          applyWorkflowFrame(queryClient, frame);
          return;
        }
        applyFrame(queryClient, frame, { activeChatId: activeRef.current });
      },
    });
    socketRef.current = socket;
    subscribedRef.current = new Set([workflowTopic(wid)]);
    socket.subscribe([workflowTopic(wid)]);

    return () => {
      socket.close();
      socketRef.current = null;
      subscribedRef.current = new Set();
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
      setEntries({});
    };
  }, [queryClient, wid]);

  // Chat topics: subscribe to additions, unsubscribe from removals.
  useEffect(() => {
    const socket = socketRef.current;
    if (!socket) return;
    const ids: string[] = JSON.parse(chatKey);
    const wanted = new Set([workflowTopic(wid), ...ids.map(chatTopic)]);
    const current = subscribedRef.current;
    const added = [...wanted].filter(t => !current.has(t));
    const removed = [...current].filter(t => !wanted.has(t));
    if (added.length > 0) socket.subscribe(added);
    if (removed.length > 0) socket.unsubscribe(removed);
    subscribedRef.current = wanted;
  }, [wid, chatKey]);

  const sendTyping = useCallback((chatId: string, threadRootId: string | null) => {
    socketRef.current?.send({ type: "typing", chatId, threadRootId });
  }, []);

  const typing = useMemo(() => {
    const byChat: Record<string, TypingUser[]> = {};
    for (const e of Object.values(entries)) {
      (byChat[e.chatId] ??= []).push({ uid: e.uid, name: e.name, threadRootId: e.threadRootId });
    }
    return byChat;
  }, [entries]);

  return { status, typing, sendTyping };
}

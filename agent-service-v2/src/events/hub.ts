import type { ServerFrame } from "@texera-v2/protocol";

/** Anything that can receive server frames: a WebSocket connection in production, a fake in tests. */
export interface HubClient {
  send(frame: ServerFrame): void;
}

export interface EventHub {
  subscribe(topic: string, client: HubClient): void;
  unsubscribe(topic: string, client: HubClient): void;
  isSubscribed(topic: string, client: HubClient): boolean;
  subscriberCount(topic: string): number;
  /** Sends the frame to every subscriber of the topic, except `except` (the sender of a typing frame). */
  publish(topic: string, frame: ServerFrame, except?: HubClient): void;
  /** Drops the client from every topic (called when its connection closes). */
  removeClient(client: HubClient): void;
}

/** Single-instance pub/sub. Topics are plain strings such as `chat:<id>` or `workflow:<wid>`. */
export function createEventHub(): EventHub {
  const topics = new Map<string, Set<HubClient>>();
  const clientTopics = new Map<HubClient, Set<string>>();

  return {
    subscribe(topic, client) {
      const subs = topics.get(topic) ?? new Set<HubClient>();
      subs.add(client);
      topics.set(topic, subs);
      const mine = clientTopics.get(client) ?? new Set<string>();
      mine.add(topic);
      clientTopics.set(client, mine);
    },

    unsubscribe(topic, client) {
      const subs = topics.get(topic);
      if (subs) {
        subs.delete(client);
        if (subs.size === 0) topics.delete(topic);
      }
      const mine = clientTopics.get(client);
      if (mine) {
        mine.delete(topic);
        if (mine.size === 0) clientTopics.delete(client);
      }
    },

    isSubscribed(topic, client) {
      return topics.get(topic)?.has(client) ?? false;
    },

    subscriberCount(topic) {
      return topics.get(topic)?.size ?? 0;
    },

    publish(topic, frame, except) {
      for (const client of topics.get(topic) ?? []) {
        if (client !== except) client.send(frame);
      }
    },

    removeClient(client) {
      for (const topic of clientTopics.get(client) ?? []) {
        const subs = topics.get(topic);
        if (subs) {
          subs.delete(client);
          if (subs.size === 0) topics.delete(topic);
        }
      }
      clientTopics.delete(client);
    },
  };
}

import type { ReactNode } from "react";

export interface ChannelViewProps {
  header: ReactNode;
  list: ReactNode;
  typing: ReactNode;
  composer: ReactNode;
}

/** Full-height channel layout: header, scrolling list, typing line, composer. */
export function ChannelView({ header, list, typing, composer }: ChannelViewProps) {
  return (
    <div className="flex h-full min-h-0 flex-col bg-surface">
      <div className="shrink-0">{header}</div>
      <div className="flex min-h-0 flex-1 flex-col">{list}</div>
      <div className="shrink-0">{typing}</div>
      <div className="shrink-0 border-t border-line px-4 py-3">{composer}</div>
    </div>
  );
}

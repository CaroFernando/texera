/** "Ana is typing…" line. Renders nothing when nobody is typing. */
export function TypingIndicator({ names }: { names: string[] }) {
  if (names.length === 0) return null;
  const text =
    names.length === 1
      ? `${names[0]} is typing…`
      : names.length === 2
        ? `${names[0]} and ${names[1]} are typing…`
        : "Several people are typing…";
  return (
    <div role="status" aria-live="polite" className="flex h-6 items-center gap-2 px-4 text-[12px] text-ink-3">
      <span className="flex gap-0.5" aria-hidden="true">
        {[0, 1, 2].map(i => (
          <span
            key={i}
            className="size-1 animate-bounce rounded-full bg-ink-3"
            style={{ animationDelay: `${i * 120}ms` }}
          />
        ))}
      </span>
      {text}
    </div>
  );
}

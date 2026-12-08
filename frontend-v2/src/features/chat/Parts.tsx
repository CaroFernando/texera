import type { Part } from "@texera-v2/protocol";
import { colorFor } from "@/components/ui/avatar-utils";
import { cn } from "@/components/ui/cn";
import { ChatImage } from "./ChatImages";

/** Live operator lookup and hover/select callbacks shared by every operator reference in a message. */
export interface OperatorHandlers {
  /** The operator's current name, or undefined when the operator no longer exists. */
  operatorName: (operatorId: string) => string | undefined;
  onHoverOperators?: (operatorIds: string[]) => void;
  onSelectOperator?: (operatorId: string) => void;
}

export interface OperatorChipProps extends OperatorHandlers {
  operatorId: string;
  /** Name stored when the reference was sent; shown struck through if the operator was deleted. */
  label: string;
}

/** Operator reference chip. Shows the live name; a deleted operator shows the stored label struck through. */
export function OperatorChip({
  operatorId,
  label,
  operatorName,
  onHoverOperators,
  onSelectOperator,
}: OperatorChipProps) {
  const live = operatorName(operatorId);
  if (live === undefined) {
    return (
      <span
        title="Deleted operator"
        className="mx-0.5 inline-flex items-center rounded-md border border-line bg-paper px-1.5 py-px align-middle text-[12px] text-ink-3 line-through"
      >
        {label}
      </span>
    );
  }
  return (
    <button
      type="button"
      onMouseEnter={() => onHoverOperators?.([operatorId])}
      onMouseLeave={() => onHoverOperators?.([])}
      onFocus={() => onHoverOperators?.([operatorId])}
      onBlur={() => onHoverOperators?.([])}
      onClick={() => onSelectOperator?.(operatorId)}
      className="mx-0.5 inline-flex cursor-pointer items-center rounded-md border border-line bg-paper px-1.5 py-px align-middle text-[12px] font-medium text-ink hover:border-agent hover:bg-agent-soft"
    >
      {live}
    </button>
  );
}

/** Renders message parts: text keeps its newlines, mentions are colored, operator references are chips. */
export function Parts({ parts, ...handlers }: { parts: Part[] } & OperatorHandlers) {
  return (
    <span className="break-words whitespace-pre-wrap">
      {parts.map((p, i) => {
        if (p.type === "text") return <span key={i}>{p.text}</span>;
        if (p.type === "mention") {
          const isAgent = p.target.kind === "agent";
          return (
            <span
              key={i}
              className={cn("font-semibold", isAgent && "text-agent")}
              style={isAgent ? undefined : { color: colorFor(p.target.name) }}
            >
              {`@${p.target.name}`}
            </span>
          );
        }
        if (p.type === "operatorRef") {
          return <OperatorChip key={i} operatorId={p.operatorId} label={p.label} {...handlers} />;
        }
        return <ChatImage key={i} attachmentId={p.attachmentId} alt={p.alt} width={p.width} height={p.height} />;
      })}
    </span>
  );
}

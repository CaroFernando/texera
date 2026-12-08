import { applyCommands, touchedEntities, type Command, type WorkflowContent } from "@texera-v2/protocol";

export type DraftAdd = { ok: true } | { ok: false; error: string };

/**
 * The edits one turn proposes. Every command is validated against the live workflow plus the commands already in
 * the draft, so a rejected command never enters the draft. `view()` is what later tool calls see in this turn.
 */
export class Draft {
  /** The live workflow content the turn started from (what the proposal is validated against later). */
  readonly base: WorkflowContent;
  readonly commands: Command[] = [];
  /** Title the model gave the proposal (describeProposal). */
  title: string | undefined;
  private state: WorkflowContent;
  private readonly onChange: ((commands: Command[]) => void) | undefined;

  /** `onChange` is called after every accepted command, with the commands drafted so far. */
  constructor(base: WorkflowContent, opts: { onChange?: (commands: Command[]) => void } = {}) {
    this.base = structuredClone(base);
    this.state = structuredClone(base);
    this.onChange = opts.onChange;
  }

  /** The error the command would get, or null when it is valid on top of the draft. */
  check(cmd: Command): string | null {
    return applyCommands(this.state, [cmd]).errors[0]?.message ?? null;
  }

  add(cmd: Command): DraftAdd {
    const error = this.check(cmd);
    if (error) return { ok: false, error };
    this.state = applyCommands(this.state, [cmd]).content;
    this.commands.push(cmd);
    this.onChange?.(this.commands);
    return { ok: true };
  }

  /** The workflow with the draft applied. */
  view(): WorkflowContent {
    return this.state;
  }

  /** Ids of the operators and links the draft adds, modifies or removes. */
  proposedIds(): Set<string> {
    const t = touchedEntities(this.base, this.commands);
    return new Set([...t.added, ...t.modified, ...t.removed]);
  }

  isEmpty(): boolean {
    return this.commands.length === 0;
  }
}

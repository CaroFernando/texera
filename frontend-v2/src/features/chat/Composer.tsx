import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { ATTACHMENT_MEDIA_TYPES, type Member, type Part } from "@texera-v2/protocol";
import { ArrowUp, Image as ImageIcon, X } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/components/ui/cn";
import { activeTrigger, buildParts, type ComposerToken, type Trigger } from "./composer-model";
import { attachmentProblem, type UploadedImage } from "./image-model";
import { PendingImages, type PendingImage } from "./PendingImages";

/** Minimum gap between two onTyping calls. */
export const TYPING_THROTTLE_MS = 3000;
const MAX_OPTIONS = 8;

export interface ComposerProps {
  members: Member[];
  agents: { handle: string; name: string }[];
  operators: { id: string; label: string }[];
  /** Operators the user is asking about; shown as chips above the text. */
  selection?: { id: string; label: string }[];
  onClearSelection?: () => void;
  placeholder?: string;
  /** "@" mention popup (agents and people). Default true; false in private chats, where only you read. */
  mentions?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  showAlsoToChannel?: boolean;
  channelName?: string;
  /**
   * Sync return: the draft clears immediately. Promise return: the draft stays while pending, clears on
   * resolve, and stays with an inline error on reject.
   */
  onSend: (parts: Part[], opts: { alsoToChannel: boolean }) => void | Promise<unknown>;
  /**
   * Uploads a picked, pasted or dropped image. Without it the attach button is hidden and pastes and drops
   * are ignored.
   */
  onUploadImage?: (file: File) => Promise<UploadedImage>;
  onTyping?: () => void;
}

interface Option {
  key: string;
  label: string;
  display: string;
  part: Part;
  agent: boolean;
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return typeof value === "object" && value !== null && typeof (value as { then?: unknown }).then === "function";
}

function matches(query: string, ...fields: string[]): boolean {
  const q = query.toLowerCase();
  return fields.some(f => f.toLowerCase().includes(q));
}

function buildOptions(
  trigger: Trigger,
  members: Member[],
  agents: { handle: string; name: string }[],
  operators: { id: string; label: string }[],
): Option[] {
  if (trigger.kind === "#") {
    return operators
      .filter(o => matches(trigger.query, o.label))
      .slice(0, MAX_OPTIONS)
      .map(o => ({
        key: `op:${o.id}`,
        label: o.label,
        display: `#${o.label}`,
        part: { type: "operatorRef", operatorId: o.id, label: o.label } satisfies Part,
        agent: false,
      }));
  }
  // Agents first, then people.
  const agentOptions: Option[] = agents
    .filter(a => matches(trigger.query, a.name, a.handle))
    .map(a => ({
      key: `agent:${a.handle}`,
      label: a.name,
      display: `@${a.name}`,
      part: { type: "mention", target: { kind: "agent", handle: a.handle, name: a.name } } satisfies Part,
      agent: true,
    }));
  const userOptions: Option[] = members
    .filter(m => matches(trigger.query, m.name))
    .map(m => ({
      key: `user:${m.uid}`,
      label: m.name,
      display: `@${m.name}`,
      part: { type: "mention", target: { kind: "user", uid: m.uid, name: m.name } } satisfies Part,
      agent: false,
    }));
  return [...agentOptions, ...userOptions].slice(0, MAX_OPTIONS);
}

/**
 * Message composer. "@" opens the mention popup (agents, then people), "#" the operator popup.
 * Picked items are remembered as tokens, so only the ones still in the text become mention / operator parts.
 */
export function Composer({
  members,
  agents,
  operators,
  selection = [],
  onClearSelection,
  placeholder,
  mentions = true,
  disabled = false,
  autoFocus = false,
  showAlsoToChannel = false,
  channelName,
  onSend,
  onUploadImage,
  onTyping,
}: ComposerProps) {
  const [text, setText] = useState("");
  const [caret, setCaret] = useState(0);
  const [tokens, setTokens] = useState<ComposerToken[]>([]);
  const [dismissed, setDismissed] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [alsoToChannel, setAlsoToChannel] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const pendingCaret = useRef<number | null>(null);
  const textRef = useRef("");
  const sendingRef = useRef(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [images, setImagesState] = useState<PendingImage[]>([]);
  const imagesRef = useRef<PendingImage[]>([]);
  const nextImageKey = useRef(0);
  const [imageError, setImageError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const lastTyping = useRef(Number.NEGATIVE_INFINITY);

  const commitImages = (next: PendingImage[]) => {
    imagesRef.current = next;
    setImagesState(next);
  };
  const revokePreview = (img: PendingImage) => {
    if (img.previewUrl.startsWith("blob:") && typeof URL.revokeObjectURL === "function") {
      URL.revokeObjectURL(img.previewUrl);
    }
  };

  // Release the thumbnails' object URLs when the composer unmounts.
  useEffect(() => {
    return () => imagesRef.current.forEach(revokePreview);
  }, []);

  const addFiles = (files: File[]) => {
    if (!onUploadImage) return;
    let problem: string | null = null;
    for (const file of files) {
      const reason = attachmentProblem(file);
      if (reason) {
        problem = reason;
        continue;
      }
      const key = `img-${nextImageKey.current++}`;
      const previewUrl = typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : "";
      commitImages([...imagesRef.current, { key, name: file.name, previewUrl, status: "uploading" }]);
      onUploadImage(file).then(
        uploaded =>
          commitImages(
            imagesRef.current.map(i =>
              i.key === key
                ? {
                    ...i,
                    status: "done",
                    attachmentId: uploaded.attachmentId,
                    width: uploaded.width,
                    height: uploaded.height,
                  }
                : i,
            ),
          ),
        (err: unknown) =>
          commitImages(
            imagesRef.current.map(i =>
              i.key === key
                ? { ...i, status: "error", error: err instanceof Error ? err.message : "Upload failed" }
                : i,
            ),
          ),
      );
    }
    setImageError(problem);
  };

  const removeImage = (key: string) => {
    const img = imagesRef.current.find(i => i.key === key);
    if (img) revokePreview(img);
    commitImages(imagesRef.current.filter(i => i.key !== key));
  };

  const clearSentImages = (keys: string[]) => {
    for (const img of imagesRef.current) if (keys.includes(img.key)) revokePreview(img);
    commitImages(imagesRef.current.filter(i => !keys.includes(i.key)));
  };

  const detected = activeTrigger(text, caret);
  const trigger = detected?.kind === "@" && !mentions ? null : detected;
  const options = trigger ? buildOptions(trigger, members, agents, operators) : [];
  const popupOpen = trigger !== null && !dismissed && options.length > 0;
  const idx = Math.min(activeIndex, Math.max(options.length - 1, 0));

  useLayoutEffect(() => {
    if (pendingCaret.current !== null && ref.current) {
      ref.current.setSelectionRange(pendingCaret.current, pendingCaret.current);
      pendingCaret.current = null;
    }
  }, [text]);

  const pick = (opt: Option) => {
    if (!trigger) return;
    const before = text.slice(0, trigger.start);
    const insert = `${opt.display} `;
    const next = before + insert + text.slice(caret);
    setText(next);
    setTokens(prev =>
      prev.some(t => t.display === opt.display) ? prev : [...prev, { display: opt.display, part: opt.part }],
    );
    pendingCaret.current = before.length + insert.length;
    setCaret(before.length + insert.length);
    setActiveIndex(0);
  };

  const resetDraft = () => {
    textRef.current = "";
    setText("");
    setTokens([]);
    setCaret(0);
    setDismissed(false);
    setActiveIndex(0);
    setAlsoToChannel(false);
  };

  const send = () => {
    if (disabled || sendingRef.current) return;
    if (imagesRef.current.some(i => i.status === "uploading")) return;
    const sent = imagesRef.current.filter(i => i.status === "done" && i.attachmentId);
    const sentKeys = sent.map(i => i.key);
    const imageParts = sent.map(
      i =>
        ({
          type: "image",
          attachmentId: i.attachmentId!,
          ...(i.width ? { width: i.width } : {}),
          ...(i.height ? { height: i.height } : {}),
        }) as Part,
    );
    const parts = [...buildParts(text, tokens), ...imageParts];
    if (parts.length === 0) return;
    const sentText = text;
    const result: unknown = onSend(parts, { alsoToChannel: showAlsoToChannel && alsoToChannel });
    if (!isPromiseLike(result)) {
      setSendError(null);
      resetDraft();
      clearSentImages(sentKeys);
      return;
    }
    sendingRef.current = true;
    setSending(true);
    setSendError(null);
    result.then(
      () => {
        sendingRef.current = false;
        setSending(false);
        setSendError(null);
        clearSentImages(sentKeys);
        // Keep anything the user typed while the send was pending.
        if (textRef.current === sentText) resetDraft();
      },
      (err: unknown) => {
        sendingRef.current = false;
        setSending(false);
        const detail = err instanceof Error ? ` ${err.message}` : "";
        setSendError(`Couldn't send. Try again.${detail}`);
      },
    );
  };

  const onChange = (value: string, selectionStart: number) => {
    textRef.current = value;
    setSendError(null);
    setImageError(null);
    setText(value);
    setCaret(selectionStart);
    setDismissed(false);
    setActiveIndex(0);
    if (value.trim() && onTyping) {
      const now = Date.now();
      if (now - lastTyping.current >= TYPING_THROTTLE_MS) {
        lastTyping.current = now;
        onTyping();
      }
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (popupOpen) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIndex((idx + 1) % options.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIndex((idx - 1 + options.length) % options.length);
        return;
      }
      if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
        e.preventDefault();
        pick(options[idx]!);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setDismissed(true);
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  };

  const hasUploading = images.some(i => i.status === "uploading");
  const hasSendableImage = images.some(i => i.status === "done");
  const canSend = !disabled && !hasUploading && (text.trim().length > 0 || hasSendableImage);
  const label = channelName ? `Message #${channelName}` : "Message";

  return (
    <div className="relative">
      {popupOpen && (
        <div className="absolute bottom-full left-0 z-20 mb-1 w-72 overflow-hidden rounded-lg border border-line bg-surface py-1 shadow-lg">
          <div className="px-2.5 pb-1 text-[10.5px] font-medium tracking-wide text-ink-3 uppercase">
            {trigger.kind === "@" ? "Mention a person or agent" : "Reference an operator"}
          </div>
          {options.map((o, i) => (
            <button
              key={o.key}
              type="button"
              role="option"
              aria-selected={i === idx}
              onMouseDown={e => {
                e.preventDefault();
                pick(o);
              }}
              className={cn(
                "flex w-full cursor-pointer items-center gap-2 px-2.5 py-1.5 text-left text-[13px]",
                i === idx && "bg-paper",
              )}
            >
              {trigger.kind === "@" && <Avatar name={o.label} kind={o.agent ? "agent" : "human"} size={18} />}
              <span className="truncate">{o.label}</span>
              {o.agent && <span className="ml-auto rounded bg-agent-soft px-1 text-[10px] text-agent">agent</span>}
            </button>
          ))}
        </div>
      )}

      <div
        className={cn(
          "rounded-xl border border-line-strong bg-surface focus-within:border-ink/40",
          dragOver && "border-agent ring-2 ring-agent/30",
        )}
        onDragOver={e => {
          if (!onUploadImage || !e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={e => {
          if (!onUploadImage) return;
          e.preventDefault();
          setDragOver(false);
          addFiles(Array.from(e.dataTransfer.files));
        }}
      >
        {selection.length > 0 && (
          <div className="flex flex-wrap items-center gap-1 border-b border-line px-2.5 py-1.5 text-[11.5px] text-ink-3">
            asking about
            {selection.map(s => (
              <span
                key={s.id}
                className="rounded-md border border-line bg-paper px-1.5 py-px text-[12px] font-medium text-ink"
              >
                {s.label}
              </span>
            ))}
            <button
              type="button"
              aria-label="Clear selection"
              title="Clear selection"
              onClick={() => onClearSelection?.()}
              className="ml-auto cursor-pointer hover:text-ink"
            >
              <X size={12} />
            </button>
          </div>
        )}
        {images.length > 0 && <PendingImages images={images} onRemove={removeImage} />}
        {imageError && (
          <p role="alert" className="px-2.5 pt-2 text-[12px] text-err">
            {imageError}
          </p>
        )}
        <textarea
          ref={ref}
          rows={2}
          value={text}
          disabled={disabled}
          autoFocus={autoFocus}
          aria-label={label}
          placeholder={placeholder ?? "Message the channel. Type @ to mention, # to reference an operator"}
          onChange={e => onChange(e.target.value, e.target.selectionStart)}
          onSelect={e => setCaret(e.currentTarget.selectionStart)}
          onKeyDown={onKeyDown}
          onPaste={(e: ClipboardEvent<HTMLTextAreaElement>) => {
            if (!onUploadImage) return;
            const files = Array.from(e.clipboardData.items)
              .filter(item => item.kind === "file" && item.type.startsWith("image/"))
              .map(item => item.getAsFile())
              .filter((f): f is File => f !== null);
            if (files.length === 0) return;
            e.preventDefault();
            addFiles(files);
          }}
          className="block w-full resize-none bg-transparent px-3 pt-2.5 text-[13.5px] outline-none placeholder:text-ink-3 disabled:cursor-not-allowed disabled:opacity-60"
        />
        <div className="flex items-center gap-2 px-2 pb-2">
          {showAlsoToChannel && (
            <label className="flex cursor-pointer items-center gap-1.5 text-[12px] text-ink-2">
              <input
                type="checkbox"
                checked={alsoToChannel}
                disabled={disabled}
                onChange={e => setAlsoToChannel(e.target.checked)}
              />
              {`Also send to #${channelName ?? "channel"}`}
            </label>
          )}
          <span className="flex-1" />
          {onUploadImage && (
            <>
              <input
                ref={fileInput}
                type="file"
                accept={ATTACHMENT_MEDIA_TYPES.join(",")}
                multiple
                aria-label="Image files"
                className="hidden"
                onChange={e => {
                  addFiles(Array.from(e.target.files ?? []));
                  e.target.value = "";
                }}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                aria-label="Attach image"
                title="Attach image"
                disabled={disabled}
                onClick={() => fileInput.current?.click()}
              >
                <ImageIcon size={14} />
              </Button>
            </>
          )}
          <Button
            type="button"
            variant="primary"
            size="icon"
            className="h-7 w-7 rounded-lg"
            aria-label="Send"
            disabled={!canSend || sending || hasUploading}
            onClick={send}
          >
            {sending ? <Spinner size={12} label="Sending" /> : <ArrowUp size={14} />}
          </Button>
        </div>
      </div>
      {sendError && (
        <p role="alert" className="mt-1 px-1 text-[12px] text-err">
          {sendError}
        </p>
      )}
    </div>
  );
}

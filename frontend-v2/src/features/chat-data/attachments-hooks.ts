import { useCallback, useEffect, useReducer, useRef, useSyncExternalStore } from "react";
import { useMutation } from "@tanstack/react-query";
import { uploadAttachment, type UploadFile } from "@/lib/api/attachments";
import {
  acquireAttachmentUrl,
  getAttachmentState,
  subscribeAttachment,
  type AttachmentUrlState,
} from "./attachment-store";

export interface UploadedImage {
  attachmentId: string;
  width: number | null;
  height: number | null;
}

const NO_IMAGE: AttachmentUrlState = { url: null, loading: false, error: null };

/** An image that is neither loaded nor failed is still loading. */
function withLoading(state: AttachmentUrlState): AttachmentUrlState {
  return state.url === null && state.error === null && !state.loading ? { ...state, loading: true } : state;
}

/** Uploads an image to a chat. `mutateAsync(file)` resolves to the id and size to put in an image part. */
export function useUploadAttachment(chatId: string) {
  return useMutation<UploadedImage, Error, UploadFile>({
    mutationFn: async file => {
      const attachment = await uploadAttachment(chatId, file);
      return { attachmentId: attachment.id, width: attachment.width, height: attachment.height };
    },
  });
}

/**
 * The displayable image of an attachment. The image is held while the component is mounted and
 * released on unmount. `loading` is true from the first render until the image is ready or failed.
 */
export function useAttachmentUrl(attachmentId: string | null): AttachmentUrlState {
  useEffect(() => (attachmentId === null ? undefined : acquireAttachmentUrl(attachmentId)), [attachmentId]);

  const subscribe = useCallback(
    (listener: () => void) => (attachmentId === null ? () => {} : subscribeAttachment(attachmentId, listener)),
    [attachmentId],
  );
  const getSnapshot = useCallback(
    () => (attachmentId === null ? NO_IMAGE : getAttachmentState(attachmentId)),
    [attachmentId],
  );
  const state = useSyncExternalStore(subscribe, getSnapshot);
  return attachmentId === null ? state : withLoading(state);
}

/**
 * The resolver a chat renders images with (`resolveImage(id)` → the same shape as useAttachmentUrl).
 *
 * Rendering never downloads. The first call for an id queues it; the queue is acquired in a microtask
 * after the current render, or when the host mounts if the microtask ran first. Acquiring re-renders
 * the host as the images load. A microtask rather than an effect because a child can ask for an image
 * in a render the host does not take part in. Images stay held until the host unmounts.
 */
export function useChatImageResolver(): (attachmentId: string) => AttachmentUrlState {
  const held = useRef(new Map<string, () => void>());
  const queued = useRef(new Set<string>());
  const mounted = useRef(false);
  const [, rerender] = useReducer((n: number) => n + 1, 0);

  const acquireQueued = useCallback(() => {
    // Not mounted yet: keep the queue; the mount effect acquires it.
    if (!mounted.current) return;
    for (const attachmentId of queued.current) {
      if (held.current.has(attachmentId)) continue;
      const release = acquireAttachmentUrl(attachmentId);
      const unsubscribe = subscribeAttachment(attachmentId, rerender);
      held.current.set(attachmentId, () => {
        unsubscribe();
        release();
      });
    }
    queued.current.clear();
  }, []);

  useEffect(() => {
    mounted.current = true;
    acquireQueued();
    const images = held.current;
    const queuedIds = queued.current;
    return () => {
      mounted.current = false;
      for (const release of images.values()) release();
      images.clear();
      queuedIds.clear();
    };
  }, [acquireQueued]);

  return useCallback(
    (attachmentId: string) => {
      if (!held.current.has(attachmentId)) {
        const schedule = queued.current.size === 0;
        queued.current.add(attachmentId);
        if (schedule) queueMicrotask(acquireQueued);
      }
      return withLoading(getAttachmentState(attachmentId));
    },
    [acquireQueued],
  );
}

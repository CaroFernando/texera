import type { SessionUser } from "@texera-v2/protocol";
import { TexeraError, type TexeraClient } from "../texera/client";

/** Access to a workflow was refused by Texera (401/403/404) or Texera could not answer (502). */
export class AccessError extends Error {
  constructor(
    readonly status: 401 | 403 | 404 | 502,
    message: string,
  ) {
    super(message);
    this.name = "AccessError";
  }
}

export interface AccessChecker {
  /** Resolves when the user may use the workflow; `readonly` is Texera's view of the workflow. Throws AccessError. */
  check(user: SessionUser, token: string, wid: number): Promise<{ readonly: boolean }>;
}

export interface AccessCheckerOptions {
  /** How long a successful check is reused, per user and workflow. */
  ttlMs?: number;
  now?: () => number;
}

/**
 * Chat access follows Texera access to the chat's workflow: the workflow is read with the caller's own token,
 * so Texera decides. Successful answers are cached per uid and wid for `ttlMs`; refusals are never cached.
 */
export function createAccessChecker(
  texera: Pick<TexeraClient, "getWorkflow">,
  opts: AccessCheckerOptions = {},
): AccessChecker {
  const ttlMs = opts.ttlMs ?? 60_000;
  const now = opts.now ?? Date.now;
  const cache = new Map<string, { readonly: boolean; expiresAt: number }>();

  return {
    async check(user, token, wid) {
      const key = `${user.uid}:${wid}`;
      const hit = cache.get(key);
      if (hit && hit.expiresAt > now()) return { readonly: hit.readonly };

      try {
        const workflow = await texera.getWorkflow(wid, token);
        const result = { readonly: workflow.readonly };
        cache.set(key, { ...result, expiresAt: now() + ttlMs });
        return result;
      } catch (err) {
        if (err instanceof TexeraError) {
          if (err.status === 401 || err.status === 403 || err.status === 404) {
            cache.delete(key);
            throw new AccessError(err.status, err.message);
          }
          throw new AccessError(502, err.message);
        }
        throw err;
      }
    },
  };
}

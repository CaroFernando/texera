/*
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

import { useCallback, useEffect, useRef, type RefObject } from "react";
import { useReactFlow } from "@xyflow/react";
import { prefersReducedMotion } from "@/lib/motion";
import { OPERATOR_SIZE, isComfortablyVisible, shouldFollow, type BadgeTarget } from "./suggestion-motion";

const FOLLOW_MS = 500;

/**
 * Camera follow for the agent badge. When the target changes and sits outside the viewport (or at its edge), the
 * view centres on it, keeping the zoom. Skipped for FOLLOW_PAUSE_MS after the user pans, zooms or drags. Under
 * prefers-reduced-motion the view jumps instead of panning.
 * Returns handlers to pass to React Flow's onMoveStart / onMoveEnd: only user moves (with an event) count.
 */
export function useFollowAgent(opts: {
  enabled: boolean;
  target: BadgeTarget | null;
  containerRef: RefObject<HTMLElement | null>;
}): { onUserMove: (event: unknown) => void } {
  const { enabled, target, containerRef } = opts;
  const { getViewport, setCenter } = useReactFlow();
  const lastUserMoveRef = useRef<number | null>(null);
  const followedRef = useRef<string | null>(null);

  const onUserMove = useCallback((event: unknown) => {
    if (event) lastUserMoveRef.current = Date.now();
  }, []);

  const targetId = target?.id ?? null;
  const tx = target?.x;
  const ty = target?.y;
  useEffect(() => {
    if (!enabled || targetId === null || tx === undefined || ty === undefined) return;
    const el = containerRef.current;
    const size = { width: el?.clientWidth ?? 0, height: el?.clientHeight ?? 0 };
    const vp = getViewport();
    const last = lastUserMoveRef.current;
    const visible = isComfortablyVisible({ x: tx, y: ty }, vp, size);
    const go = shouldFollow({
      enabled,
      targetId,
      followedId: followedRef.current,
      comfortablyVisible: visible,
      msSinceUserMove: last === null ? Infinity : Date.now() - last,
    });
    if (!go) {
      // Visible targets are recorded so a later move of the same target does not pull the camera.
      if (visible) followedRef.current = targetId;
      return;
    }
    followedRef.current = targetId;
    setCenter(tx + OPERATOR_SIZE / 2, ty + OPERATOR_SIZE / 2, {
      zoom: vp.zoom,
      duration: prefersReducedMotion() ? 0 : FOLLOW_MS,
    });
  }, [enabled, targetId, tx, ty, containerRef, getViewport, setCenter]);

  return { onUserMove };
}

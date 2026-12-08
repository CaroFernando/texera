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

import { Sparkles } from "lucide-react";
import { cn } from "@/components/ui/cn";

/**
 * "Texera" badge drawn in flow coordinates (inside ViewportPortal). Glides to its target through a CSS transform
 * transition; only its label and avatar are shown.
 */
export function AgentBadge({ x, y, fading }: { x: number; y: number; fading: boolean }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "tx-agent-badge pointer-events-none absolute top-0 left-0 flex items-center gap-1",
        fading && "tx-agent-badge-fading",
      )}
      style={{ transform: `translate(${x - 20}px, ${y - 34}px)` }}
    >
      <span className="grid size-5 place-items-center rounded-full bg-agent text-on-accent shadow-sm">
        <Sparkles size={11} aria-hidden="true" />
      </span>
      <span className="rounded-full bg-surface px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap text-agent shadow-sm ring-1 ring-line">
        Texera
      </span>
    </div>
  );
}

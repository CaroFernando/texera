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
import { cn } from "./cn";
import { colorFor, initialsOf } from "./avatar-utils";

export type AvatarKind = "human" | "agent";

export interface AvatarProps {
  name: string;
  /** Any CSS color. When omitted, a stable color is derived from the name. */
  color?: string;
  /** Humans are circles with initials; agents are rounded squares with a sparkle. */
  kind?: AvatarKind;
  /** Diameter in px. */
  size?: number;
  className?: string;
}

export function Avatar({ name, color, kind = "human", size = 24, className }: AvatarProps) {
  const isAgent = kind === "agent";
  return (
    <span
      role="img"
      aria-label={name}
      title={name}
      className={cn(
        "inline-flex shrink-0 items-center justify-center font-semibold text-white select-none",
        isAgent ? "rounded-[30%] text-on-ai" : "rounded-full",
        className,
      )}
      style={{
        width: size,
        height: size,
        background: color ?? (isAgent ? "var(--color-ai)" : colorFor(name)),
        fontSize: size * 0.4,
      }}
    >
      {isAgent ? (
        <Sparkles width={size * 0.55} height={size * 0.55} strokeWidth={2.2} aria-hidden="true" />
      ) : (
        initialsOf(name)
      )}
    </span>
  );
}

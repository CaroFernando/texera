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

import { Monitor, Moon, Sun, type LucideIcon } from "lucide-react";
import { cn } from "../ui/cn";
import { useTheme, type ThemePref } from "@/stores/theme";

const OPTIONS: { pref: ThemePref; label: string; Icon: LucideIcon }[] = [
  { pref: "light", label: "Light theme", Icon: Sun },
  { pref: "dark", label: "Dark theme", Icon: Moon },
  { pref: "system", label: "Match system", Icon: Monitor },
];

/** Three-way theme switch (light / dark / match system), bound to the theme store. */
export function ThemeToggle({ className }: { className?: string }) {
  const pref = useTheme(s => s.pref);
  const setPref = useTheme(s => s.setPref);
  return (
    <div role="group" aria-label="Theme" className={cn("inline-flex rounded-lg bg-ink/[0.07] p-0.5", className)}>
      {OPTIONS.map(({ pref: value, label, Icon }) => {
        const active = pref === value;
        return (
          <button
            key={value}
            type="button"
            aria-label={label}
            aria-pressed={active}
            title={label}
            onClick={() => setPref(value)}
            className={cn(
              "grid size-7 cursor-pointer place-items-center rounded-md text-ink-3 transition-colors hover:text-ink",
              active && "bg-surface text-ink shadow-sm",
            )}
          >
            <Icon width={14} height={14} aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}

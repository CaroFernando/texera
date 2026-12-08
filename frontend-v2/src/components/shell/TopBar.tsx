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

import { useEffect, useRef, useState, type ReactNode } from "react";
import { LogOut } from "lucide-react";
import { Avatar } from "../ui/avatar";
import { cn } from "../ui/cn";
import { ThemeToggle } from "./ThemeToggle";

export interface TopBarUser {
  name: string;
  email?: string;
}

export interface TopBarProps {
  /** Left side: page title or breadcrumb. */
  title?: ReactNode;
  /** Right side, before the theme switch and user menu. */
  actions?: ReactNode;
  user?: TopBarUser | null;
  onLogout?: () => void;
}

function UserMenu({ user, onLogout }: { user: TopBarUser; onLogout?: () => void }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-label="User menu"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(v => !v)}
        className="cursor-pointer rounded-full transition-transform hover:-translate-y-0.5 focus-visible:ring-2 focus-visible:ring-agent focus-visible:outline-none"
      >
        <Avatar name={user.name} size={26} />
      </button>
      {open ? (
        <div
          role="menu"
          className="absolute top-full right-0 z-50 mt-1.5 w-56 rounded-lg border border-line bg-surface p-1 shadow-lg"
        >
          <div className="px-2.5 py-2">
            <div className="truncate text-[13px] font-semibold text-ink">{user.name}</div>
            {user.email ? <div className="truncate text-[11.5px] text-ink-3">{user.email}</div> : null}
          </div>
          {onLogout ? (
            <>
              <div className="my-1 h-px bg-line" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onLogout();
                }}
                className={cn(
                  "flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] text-ink-2 hover:bg-paper hover:text-ink",
                )}
              >
                <LogOut width={14} height={14} aria-hidden="true" />
                Sign out
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Top bar on the topbar color: title on the left, actions, theme switch and user menu on the right. */
export function TopBar({ title, actions, user, onLogout }: TopBarProps) {
  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line bg-topbar px-3">
      <div className="min-w-0 flex-1 truncate text-[13.5px] font-semibold text-ink">{title}</div>
      <div className="flex items-center gap-2">
        {actions}
        <ThemeToggle />
        {user ? <UserMenu user={user} onLogout={onLogout} /> : null}
      </div>
    </header>
  );
}

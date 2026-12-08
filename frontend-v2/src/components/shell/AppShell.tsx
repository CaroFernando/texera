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

import type { ReactNode } from "react";
import { useApplyTheme } from "@/stores/theme";
import { NavRail } from "./NavRail";
import { TopBar, type TopBarUser } from "./TopBar";

export interface AppShellProps {
  title?: ReactNode;
  actions?: ReactNode;
  user?: TopBarUser | null;
  onLogout?: () => void;
  children?: ReactNode;
}

/**
 * Application frame: navigation rail on the left, top bar and page content on the right.
 * Must render inside a react-router context (the rail uses NavLink).
 */
export function AppShell({ title, actions, user, onLogout, children }: AppShellProps) {
  useApplyTheme();
  return (
    <div className="flex h-full bg-canvas text-ink">
      <NavRail user={user} />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar title={title} actions={actions} user={user} onLogout={onLogout} />
        <main className="min-h-0 flex-1 overflow-auto">{children}</main>
      </div>
    </div>
  );
}

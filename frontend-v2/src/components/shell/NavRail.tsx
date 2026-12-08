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

import { NavLink } from "react-router";
import { Database, GitBranch, History, LayoutGrid, Settings, Sparkles, type LucideIcon } from "lucide-react";
import { Avatar } from "../ui/avatar";
import { cn } from "../ui/cn";

export interface NavRailUser {
  name: string;
  email?: string;
}

const ITEM_CLASS = "grid size-9 place-items-center rounded-lg transition-colors";
const ENABLED_CLASS = "cursor-pointer hover:bg-ink/[0.08] hover:text-ink";
const DISABLED_CLASS = "cursor-not-allowed opacity-40";

function DisabledItem({ label, Icon }: { label: string; Icon: LucideIcon }) {
  return (
    <button type="button" disabled title="Coming soon" aria-label={label} className={cn(ITEM_CLASS, DISABLED_CLASS)}>
      <Icon width={17} height={17} aria-hidden="true" />
    </button>
  );
}

/** 52px app-wide navigation rail on the sidebar color. */
export function NavRail({ user }: { user?: NavRailUser | null }) {
  return (
    <nav
      aria-label="Main"
      className="flex w-[52px] shrink-0 flex-col items-center gap-1 border-r border-line bg-sidebar py-2.5 text-sidebar-ink"
    >
      <img
        src="/brand/texera-mark.svg"
        alt="Apache Texera"
        title="Apache Texera"
        draggable={false}
        className="mb-2 h-9 w-auto select-none"
      />

      <NavLink
        to="/workflows"
        title="Workflows"
        aria-label="Workflows"
        className={({ isActive }) => cn(ITEM_CLASS, ENABLED_CLASS, isActive && "bg-agent-soft text-ink")}
      >
        <LayoutGrid width={17} height={17} aria-hidden="true" />
      </NavLink>

      <NavLink
        to="/datasets"
        title="Datasets"
        aria-label="Datasets"
        className={({ isActive }) => cn(ITEM_CLASS, ENABLED_CLASS, isActive && "bg-agent-soft text-ink")}
      >
        <Database width={17} height={17} aria-hidden="true" />
      </NavLink>
      <DisabledItem label="Versions" Icon={History} />
      <DisabledItem label="Runs" Icon={GitBranch} />
      <DisabledItem label="Agents" Icon={Sparkles} />

      <span className="flex-1" />

      <DisabledItem label="Settings" Icon={Settings} />
      {user ? <Avatar name={user.name} size={28} /> : null}
    </nav>
  );
}

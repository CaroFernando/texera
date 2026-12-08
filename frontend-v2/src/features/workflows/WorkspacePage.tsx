/**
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

import type { WorkflowSummary } from "@texera-v2/protocol";
import { Link, useNavigate, useParams } from "react-router";
import { AppShell } from "@/components/shell/AppShell";
import { Button } from "@/components/ui/button";
import { queryKeys } from "@/lib/query";
import { parseWid } from "./wid";
import { useSession } from "@/lib/session";
import { useQueryClient } from "@tanstack/react-query";

export function WorkspacePage() {
  const { wid: rawWid } = useParams();
  const navigate = useNavigate();
  const user = useSession(s => s.user);
  const queryClient = useQueryClient();

  const wid = parseWid(rawWid);
  const shellUser = user ? { name: user.name || user.email || "Texera user", email: user.email } : null;
  const onLogout = () => {
    useSession.getState().signOut();
    navigate("/login", { replace: true });
  };

  if (wid === null) {
    return (
      <AppShell user={shellUser} onLogout={onLogout}>
        <div className="flex flex-col items-center gap-3 px-6 py-24">
          <p className="text-[16px] font-semibold">Workflow not found</p>
          <Link to="/workflows" className="text-[13px] font-medium text-agent hover:underline">
            Back to workflows
          </Link>
        </div>
      </AppShell>
    );
  }

  // Use the cached name when the list has already loaded; never fetch just for the title.
  const cached = queryClient.getQueryData<WorkflowSummary[]>(queryKeys.workflows);
  const name = cached?.find(w => w.wid === wid)?.name ?? `Workflow ${wid}`;

  return (
    <AppShell
      title={
        <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-[13px]">
          <Link to="/workflows" className="text-ink-3 hover:text-ink hover:underline">
            Workflows
          </Link>
          <span aria-hidden="true" className="text-ink-3">
            /
          </span>
          <span className="truncate font-medium text-ink">{name}</span>
        </nav>
      }
      user={shellUser}
      onLogout={onLogout}
    >
      <div className="flex h-full min-h-[60vh] items-center justify-center p-6">
        <div className="flex max-w-md flex-col items-center gap-4 rounded-xl border border-dashed border-line-strong bg-canvas p-10 text-center">
          <p className="text-[14px] font-medium">The collaborative canvas arrives in milestone M1.</p>
          <p className="text-[12.5px] text-ink-3">Opening a workflow shows its editor here once M1 lands.</p>
          <Button variant="outline" size="sm" onClick={() => navigate("/workflows")}>
            Back to workflows
          </Button>
        </div>
      </div>
    </AppShell>
  );
}

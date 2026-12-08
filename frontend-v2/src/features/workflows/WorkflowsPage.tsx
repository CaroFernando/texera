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

import { Plus, Trash2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Link, useNavigate } from "react-router";
import { AppShell } from "@/components/shell/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { useCreateWorkflow, useDeleteWorkflow, useWorkflows } from "@/lib/query";
import { useSession } from "@/lib/session";
import type { WorkflowSummary } from "@texera-v2/protocol";
import { errorMessage } from "../errors";
import { formatRelativeTime } from "./format";

function WorkflowRow({
  workflow,
  now,
  deleting,
  onDelete,
}: {
  workflow: WorkflowSummary;
  now: number;
  deleting: boolean;
  onDelete: (workflow: WorkflowSummary) => void;
}) {
  const modified = formatRelativeTime(workflow.lastModifiedAt, now);
  return (
    <li className="flex items-center gap-4 px-4 py-3">
      <div className="min-w-0 flex-1">
        <Link
          to={`/workflows/${workflow.wid}`}
          className="block truncate text-[13.5px] font-medium text-ink hover:text-agent hover:underline"
        >
          {workflow.name}
        </Link>
        {workflow.description ? <p className="truncate text-[12px] text-ink-3">{workflow.description}</p> : null}
      </div>
      <span className="hidden w-24 truncate text-[12.5px] text-ink-2 sm:block">
        {workflow.isOwner ? "You" : workflow.ownerName || "Shared"}
      </span>
      <span className="w-28 text-right text-[12.5px] text-ink-3">{modified}</span>
      {workflow.isOwner ? (
        <Button
          variant="danger"
          size="icon"
          aria-label={`Delete ${workflow.name}`}
          title="Delete"
          disabled={deleting}
          onClick={() => onDelete(workflow)}
        >
          <Trash2 width={15} height={15} aria-hidden="true" />
        </Button>
      ) : null}
    </li>
  );
}

export function WorkflowsPage() {
  const navigate = useNavigate();
  const user = useSession(s => s.user);
  const workflows = useWorkflows();
  const createWorkflow = useCreateWorkflow();
  const deleteWorkflow = useDeleteWorkflow();
  const [query, setQuery] = useState("");

  const all = workflows.data ?? [];
  const needle = query.trim().toLowerCase();
  const visible = needle ? all.filter(x => x.name.toLowerCase().includes(needle)) : all;
  const [now] = useState(() => Date.now());

  function onCreate() {
    createWorkflow.mutate(undefined, {
      onSuccess: workflow => navigate(`/workflows/${workflow.wid}`),
    });
  }

  function onLogout() {
    useSession.getState().signOut();
    navigate("/login", { replace: true });
  }

  function onDelete(workflow: WorkflowSummary) {
    if (!window.confirm(`Delete “${workflow.name}”? This can't be undone.`)) return;
    deleteWorkflow.mutate(workflow.wid);
  }

  let body: ReactNode;
  if (workflows.isPending) {
    body = (
      <div className="flex items-center justify-center gap-2 py-16 text-[13px] text-ink-3">
        <Spinner label="Loading workflows" /> Loading workflows…
      </div>
    );
  } else if (workflows.isError) {
    body = (
      <div className="flex flex-col items-start gap-3 rounded-lg border border-err/30 bg-err/5 p-4">
        <p role="alert" className="text-[13px] text-err">
          Could not load workflows: {errorMessage(workflows.error, "unknown error")}
        </p>
        <Button variant="outline" size="sm" onClick={() => void workflows.refetch()}>
          Retry
        </Button>
      </div>
    );
  } else if (all.length === 0) {
    body = (
      <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-line-strong py-16">
        <p className="text-[14px] font-medium">No workflows yet</p>
        <p className="text-[12.5px] text-ink-3">Create one to start building in the canvas.</p>
        <Button variant="primary" size="md" onClick={onCreate} disabled={createWorkflow.isPending}>
          <Plus width={14} height={14} aria-hidden="true" />
          New workflow
        </Button>
      </div>
    );
  } else if (visible.length === 0) {
    body = <p className="py-16 text-center text-[13px] text-ink-3">No workflows match “{query.trim()}”.</p>;
  } else {
    body = (
      <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
        {visible.map(w => (
          <WorkflowRow
            key={w.wid}
            workflow={w}
            now={now}
            deleting={deleteWorkflow.isPending && deleteWorkflow.variables === w.wid}
            onDelete={onDelete}
          />
        ))}
      </ul>
    );
  }

  return (
    <AppShell
      title="Workflows"
      user={user ? { name: user.name || user.email || "Texera user", email: user.email } : null}
      onLogout={onLogout}
    >
      <div className="mx-auto flex max-w-4xl flex-col gap-5 px-6 py-8">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-[20px] font-semibold">Workflows</h1>
          {workflows.data ? <span className="text-[13px] text-ink-3">{all.length}</span> : null}
          <div className="ml-auto flex items-center gap-2">
            <Input
              type="search"
              aria-label="Search workflows"
              placeholder="Search workflows"
              className="w-56"
              value={query}
              onChange={e => setQuery(e.target.value)}
            />
            <Button variant="primary" size="md" onClick={onCreate} disabled={createWorkflow.isPending}>
              <Plus width={14} height={14} aria-hidden="true" />
              New workflow
            </Button>
          </div>
        </div>

        {createWorkflow.isError ? (
          <p role="alert" className="text-[12.5px] text-err">
            Could not create workflow: {errorMessage(createWorkflow.error, "unknown error")}
          </p>
        ) : null}
        {deleteWorkflow.isError ? (
          <p role="alert" className="text-[12.5px] text-err">
            Could not delete workflow: {errorMessage(deleteWorkflow.error, "unknown error")}
          </p>
        ) : null}

        {body}
      </div>
    </AppShell>
  );
}

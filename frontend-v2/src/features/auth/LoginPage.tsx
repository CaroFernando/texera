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

import { type FormEvent, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { ThemeToggle } from "@/components/shell/ThemeToggle";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { fromPath } from "@/app/paths";
import { ApiError } from "@/lib/api/client";
import { login } from "@/lib/api/auth";
import { useSession } from "@/lib/session";

function loginErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "network_error") return "Can't reach the Texera server. Is it running?";
    return error.message;
  }
  return "Sign-in failed. Please try again.";
}

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canSubmit = username.trim().length > 0 && password.length > 0 && !pending;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit) return;
    setPending(true);
    setError(null);
    try {
      const token = await login(username.trim(), password);
      useSession.getState().signIn(token);
    } catch (err) {
      setError(loginErrorMessage(err));
      setPending(false);
      return;
    }
    navigate(fromPath(location.state), { replace: true });
  }

  return (
    <div className="relative flex min-h-full items-center justify-center bg-canvas px-4 py-12 text-ink">
      <div className="absolute top-4 right-4">
        <ThemeToggle />
      </div>
      <div className="w-full max-w-sm rounded-xl border border-line bg-surface p-8 shadow-sm">
        <div className="mb-6 flex flex-col items-center gap-4">
          <img src="/brand/apache-texera-logo.svg" alt="Apache Texera" className="h-9 dark:hidden" />
          <img src="/brand/apache-texera-logo-white.svg" alt="" aria-hidden="true" className="hidden h-9 dark:block" />
          <h1 className="text-[18px] font-semibold">Sign in to Texera</h1>
        </div>

        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="login-username" className="text-[12px] font-medium text-ink-2">
              Username
            </label>
            <Input
              id="login-username"
              name="username"
              autoComplete="username"
              autoFocus
              value={username}
              disabled={pending}
              aria-invalid={error ? true : undefined}
              onChange={e => setUsername(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="login-password" className="text-[12px] font-medium text-ink-2">
              Password
            </label>
            <Input
              id="login-password"
              name="password"
              type="password"
              autoComplete="current-password"
              value={password}
              disabled={pending}
              aria-invalid={error ? true : undefined}
              onChange={e => setPassword(e.target.value)}
            />
          </div>

          {error ? (
            <p role="alert" className="text-[12.5px] text-err">
              {error}
            </p>
          ) : null}

          <Button type="submit" variant="primary" size="md" className="mt-1 h-9 w-full" disabled={!canSubmit}>
            {pending ? <Spinner size={13} className="text-on-accent" label="Signing in" /> : null}
            Sign in
          </Button>
        </form>

        <p className="mt-6 text-center text-[12px] text-ink-3">
          Uses your Texera account. Accounts are created in the Texera app.
        </p>
      </div>
    </div>
  );
}

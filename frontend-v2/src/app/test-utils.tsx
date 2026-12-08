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

/** Test-only helpers for rendering the real app routes. Not imported by application code. */

import { render } from "@testing-library/react";
import { createMemoryRouter, type InitialEntry, RouterProvider } from "react-router";
import { vi } from "vitest";
import { createQueryClient } from "@/lib/query";
import { AppProviders } from "./providers";
import { routes } from "./routes";

export type FetchHandler = (init: RequestInit) => Response | Promise<Response>;

/**
 * Stubs fetch with handlers keyed by "METHOD /path". An unlisted request rejects,
 * so a missing handler fails the test loudly instead of hanging.
 */
export function stubApi(handlers: Record<string, FetchHandler>) {
  const fn = vi.fn(async (input: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${input}`;
    const handler = handlers[key];
    if (!handler) throw new TypeError(`Unexpected request in test: ${key}`);
    return handler(init ?? {});
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

/** Renders the whole app (providers + routes) at the given history entries. */
export function renderApp(entries: InitialEntry[]) {
  const router = createMemoryRouter(routes, { initialEntries: entries });
  // Same retry rules as the app, without the real backoff delay.
  const client = createQueryClient();
  const defaults = client.getDefaultOptions();
  client.setDefaultOptions({ ...defaults, queries: { ...defaults.queries, retryDelay: 0 } });
  render(
    <AppProviders client={client}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return router;
}

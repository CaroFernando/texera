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

import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useTheme } from "@/stores/theme";
import { AppShell } from "./AppShell";

const user = { name: "Ana Ruiz", email: "ana@example.com" };

function renderShell(props: Partial<Parameters<typeof AppShell>[0]> = {}, path = "/workflows") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppShell title="My workflow" user={user} {...props}>
        <p>page body</p>
      </AppShell>
    </MemoryRouter>,
  );
}

describe("AppShell", () => {
  beforeEach(() => {
    useTheme.setState({ pref: "dark", g2: true });
  });

  it("renders the title, the children and the main landmark", () => {
    renderShell();
    expect(screen.getByText("My workflow")).toBeInTheDocument();
    expect(screen.getByRole("main")).toHaveTextContent("page body");
  });

  it("marks the Workflows link active on /workflows", () => {
    renderShell({}, "/workflows");
    const link = screen.getByRole("link", { name: "Workflows" });
    expect(link).toHaveAttribute("href", "/workflows");
    expect(link).toHaveAttribute("aria-current", "page");
  });

  it("does not mark Workflows active on other routes", () => {
    renderShell({}, "/somewhere-else");
    expect(screen.getByRole("link", { name: "Workflows" })).not.toHaveAttribute("aria-current");
  });

  it("renders the not-yet-built items as disabled with a Coming soon hint", () => {
    renderShell();
    for (const name of ["Versions", "Runs", "Agents", "Settings"]) {
      const btn = screen.getByRole("button", { name });
      expect(btn).toBeDisabled();
      expect(btn).toHaveAttribute("title", "Coming soon");
    }
  });

  it("links to the datasets page", () => {
    renderShell();
    expect(screen.getByRole("link", { name: "Datasets" })).toHaveAttribute("href", "/datasets");
  });

  it("switches the dark class on <html> when the theme toggle is clicked", async () => {
    renderShell();
    expect(document.documentElement).toHaveClass("dark");

    await userEvent.click(screen.getByRole("button", { name: "Light theme" }));
    expect(document.documentElement).not.toHaveClass("dark");

    await userEvent.click(screen.getByRole("button", { name: "Dark theme" }));
    expect(document.documentElement).toHaveClass("dark");
  });

  it("calls onLogout from the user menu's Sign out item", async () => {
    const onLogout = vi.fn();
    renderShell({ onLogout });

    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "User menu" }));
    const menu = screen.getByRole("menu");
    expect(within(menu).getByText("Ana Ruiz")).toBeInTheDocument();
    expect(within(menu).getByText("ana@example.com")).toBeInTheDocument();

    await userEvent.click(within(menu).getByRole("menuitem", { name: "Sign out" }));
    expect(onLogout).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("hides the user menu when there is no user", () => {
    renderShell({ user: null });
    expect(screen.queryByRole("button", { name: "User menu" })).not.toBeInTheDocument();
  });
});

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

import { beforeEach, describe, expect, it, vi } from "vitest";
import { resolveDark, useTheme } from "./theme";

describe("useTheme", () => {
  beforeEach(() => {
    useTheme.setState({ pref: "dark", g2: true });
  });

  it("defaults to dark when nothing is stored", async () => {
    vi.resetModules();
    const fresh = await import("./theme");
    expect(fresh.useTheme.getState().pref).toBe("dark");
    expect(fresh.useTheme.getState().g2).toBe(true);
  });

  it("setPref updates the state and persists it under tx2.theme", () => {
    useTheme.getState().setPref("light");
    expect(useTheme.getState().pref).toBe("light");
    expect(localStorage.getItem("tx2.theme")).toBe("light");
  });

  it("setG2 persists 0/1 under tx2.g2", () => {
    useTheme.getState().setG2(false);
    expect(useTheme.getState().g2).toBe(false);
    expect(localStorage.getItem("tx2.g2")).toBe("0");

    useTheme.getState().setG2(true);
    expect(useTheme.getState().g2).toBe(true);
    expect(localStorage.getItem("tx2.g2")).toBe("1");
  });

  it("falls back to the default for invalid stored values", async () => {
    localStorage.setItem("tx2.theme", "neon");
    localStorage.setItem("tx2.g2", "maybe");
    vi.resetModules();
    const fresh = await import("./theme");
    expect(fresh.useTheme.getState().pref).toBe("dark");
    expect(fresh.useTheme.getState().g2).toBe(true);
  });

  it("reads a valid stored preference on load", async () => {
    localStorage.setItem("tx2.theme", "system");
    localStorage.setItem("tx2.g2", "0");
    vi.resetModules();
    const fresh = await import("./theme");
    expect(fresh.useTheme.getState().pref).toBe("system");
    expect(fresh.useTheme.getState().g2).toBe(false);
  });
});

describe("resolveDark", () => {
  it.each([
    ["dark", true, true],
    ["dark", false, true],
    ["light", true, false],
    ["light", false, false],
    ["system", true, true],
    ["system", false, false],
  ] as const)("pref %s with system dark=%s resolves to %s", (pref, systemDark, expected) => {
    expect(resolveDark(pref, systemDark)).toBe(expected);
  });
});

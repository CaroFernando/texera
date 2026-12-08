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

import { useEffect, useState } from "react";
import { create } from "zustand";

export type ThemePref = "light" | "dark" | "system";

/** Keys and values must match the pre-paint script in frontend-v2/index.html. */
export const THEME_KEY = "tx2.theme";
export const G2_KEY = "tx2.g2";
const DEFAULT_PREF: ThemePref = "dark";
const DARK_QUERY = "(prefers-color-scheme: dark)";

function readPref(): ThemePref {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === "light" || v === "dark" || v === "system" ? v : DEFAULT_PREF;
  } catch {
    return DEFAULT_PREF;
  }
}

function readG2(): boolean {
  try {
    return localStorage.getItem(G2_KEY) !== "0";
  } catch {
    return true;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage unavailable (private mode, blocked site data): the in-memory value still applies.
  }
}

export interface ThemeState {
  pref: ThemePref;
  g2: boolean;
  setPref: (pref: ThemePref) => void;
  setG2: (g2: boolean) => void;
}

export const useTheme = create<ThemeState>(set => ({
  pref: readPref(),
  g2: readG2(),
  setPref: pref => {
    write(THEME_KEY, pref);
    set({ pref });
  },
  setG2: g2 => {
    write(G2_KEY, g2 ? "1" : "0");
    set({ g2 });
  },
}));

/** Resolves a preference to "is the dark palette active". */
export function resolveDark(pref: ThemePref, systemDark: boolean): boolean {
  return pref === "dark" || (pref === "system" && systemDark);
}

function systemPrefersDark(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia(DARK_QUERY).matches;
}

/**
 * Keeps <html> in sync with the theme: class "dark" follows the resolved preference
 * (re-evaluated when the OS scheme changes), class "g2" follows the corner toggle.
 */
export function useApplyTheme(): void {
  const pref = useTheme(s => s.pref);
  const g2 = useTheme(s => s.g2);
  const [systemDark, setSystemDark] = useState(systemPrefersDark);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(DARK_QUERY);
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("dark", resolveDark(pref, systemDark));
    root.classList.toggle("g2", g2);
  }, [pref, systemDark, g2]);
}

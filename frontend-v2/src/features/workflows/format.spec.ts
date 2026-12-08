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

import { describe, expect, it } from "vitest";
import { formatRelativeTime } from "./format";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 7, 12, 0, 0);

describe("formatRelativeTime", () => {
  it("returns Unknown for a missing timestamp", () => {
    expect(formatRelativeTime(null, NOW)).toBe("Unknown");
  });

  it("reads anything under a minute as just now, including future timestamps", () => {
    expect(formatRelativeTime(NOW, NOW)).toBe("just now");
    expect(formatRelativeTime(NOW - 59_999, NOW)).toBe("just now");
    expect(formatRelativeTime(NOW + 5 * MINUTE, NOW)).toBe("just now");
  });

  it("switches to minutes at exactly one minute and stays in minutes below one hour", () => {
    expect(formatRelativeTime(NOW - MINUTE, NOW)).toBe("1 min ago");
    expect(formatRelativeTime(NOW - 5 * MINUTE, NOW)).toBe("5 min ago");
    expect(formatRelativeTime(NOW - (HOUR - 1), NOW)).toBe("59 min ago");
  });

  it("switches to hours at exactly one hour and stays in hours below one day", () => {
    expect(formatRelativeTime(NOW - HOUR, NOW)).toBe("1 h ago");
    expect(formatRelativeTime(NOW - 3 * HOUR, NOW)).toBe("3 h ago");
    expect(formatRelativeTime(NOW - (DAY - 1), NOW)).toBe("23 h ago");
  });

  it("uses days from one day until seven days, with correct plurals", () => {
    expect(formatRelativeTime(NOW - DAY, NOW)).toBe("1 day ago");
    expect(formatRelativeTime(NOW - 2 * DAY, NOW)).toBe("2 days ago");
    expect(formatRelativeTime(NOW - (7 * DAY - 1), NOW)).toBe("6 days ago");
  });

  it("falls back to an absolute date from seven days on", () => {
    const text = formatRelativeTime(NOW - 7 * DAY, NOW);
    expect(text).toMatch(/2026/);
    expect(text).not.toMatch(/ago/);
  });
});

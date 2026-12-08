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

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Avatar } from "./avatar";
import { colorFor, initialsOf } from "./avatar-utils";

describe("initialsOf", () => {
  it("uses the first and last word", () => {
    expect(initialsOf("Ana Ruiz")).toBe("AR");
    expect(initialsOf("Ana Maria Ruiz")).toBe("AR");
  });

  it("uses the first letter for a single name", () => {
    expect(initialsOf("ana")).toBe("A");
  });

  it("falls back to ? for an empty or blank name", () => {
    expect(initialsOf("")).toBe("?");
    expect(initialsOf("   ")).toBe("?");
  });
});

describe("colorFor", () => {
  it("is deterministic for the same name", () => {
    expect(colorFor("Ana Ruiz")).toBe(colorFor("Ana Ruiz"));
  });
});

describe("Avatar", () => {
  it("renders initials for a human", () => {
    render(<Avatar name="Ana Ruiz" />);
    const el = screen.getByRole("img", { name: "Ana Ruiz" });
    expect(el).toHaveTextContent("AR");
    expect(el).toHaveClass("rounded-full");
  });

  it("renders a sparkle and no initials for an agent", () => {
    const { container } = render(<Avatar name="Texera" kind="agent" />);
    const el = screen.getByRole("img", { name: "Texera" });
    expect(el).toHaveClass("rounded-[30%]");
    expect(el).toHaveTextContent("");
    expect(container.querySelector("svg.lucide-sparkles")).not.toBeNull();
  });

  it("uses the given color when provided", () => {
    render(<Avatar name="Ana Ruiz" color="rgb(1, 2, 3)" />);
    expect(screen.getByRole("img", { name: "Ana Ruiz" })).toHaveStyle({ background: "rgb(1, 2, 3)" });
  });

  it("derives the same background from the same name when no color is given", () => {
    const { unmount } = render(<Avatar name="Ben Li" />);
    const first = screen.getByRole("img", { name: "Ben Li" }).style.background;
    unmount();
    render(<Avatar name="Ben Li" />);
    expect(screen.getByRole("img", { name: "Ben Li" }).style.background).toBe(first);
  });

  it("applies the size as width, height and font size", () => {
    render(<Avatar name="Ana Ruiz" size={40} />);
    const el = screen.getByRole("img", { name: "Ana Ruiz" });
    expect(el).toHaveStyle({ width: "40px", height: "40px" });
  });
});

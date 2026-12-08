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

import type { ComponentProps } from "react";
import { cn } from "./cn";

export type InputProps = ComponentProps<"input">;

/**
 * Text input. Use with a <label> (wrapping or htmlFor) for an accessible name.
 * Set aria-invalid="true" to show the error state.
 */
export function Input({ className, type = "text", ...props }: InputProps) {
  return (
    <input
      type={type}
      className={cn(
        "h-8 w-full rounded-md border border-line-strong bg-paper px-2.5 text-[13px] text-ink outline-none placeholder:text-ink-3",
        "focus:border-agent focus:ring-2 focus:ring-agent/25",
        "disabled:cursor-not-allowed disabled:opacity-60",
        "aria-invalid:border-err aria-invalid:ring-err/25",
        className,
      )}
      {...props}
    />
  );
}

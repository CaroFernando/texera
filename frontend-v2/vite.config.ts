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
/// <reference types="vitest/config" />
import path from "node:path";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, type ProxyOptions } from "vite";

const http = (target: string, ws = false): ProxyOptions => ({ target, changeOrigin: true, secure: false, ws });

// Mirrors frontend/proxy.config.json. Order matters: specific prefixes before the "/api" catch-all.
const proxy: Record<string, ProxyOptions> = {
  "/api/v2": http("http://localhost:3002", true),
  "/api/agents": http("http://localhost:3001", true),
  "/api/operator-recommendations": http("http://localhost:3001"),
  "/api/notebook-migration": http("http://localhost:9098"),
  "/api/results": http("http://localhost:9102"),
  "/api/models": http("http://localhost:9096"),
  "/api/chat/completion": http("http://localhost:9096"),
  "/api/compile": http("http://localhost:9090"),
  "/api/workflow-to-python": http("http://localhost:9090"),
  "/api/dataset": http("http://localhost:9092"),
  "/api/model": http("http://localhost:9092"),
  "/api/access/dataset": http("http://localhost:9092"),
  "/api/access/model": http("http://localhost:9092"),
  "/api/access/computing-unit": http("http://localhost:8888"),
  "/api/config": http("http://localhost:9094"),
  "/api/computing-unit": http("http://localhost:8888"),
  "/api/pve": { target: "http://localhost:8085", secure: false, changeOrigin: false },
  "/api/cu-image": http("http://localhost:8888"),
  "/api": { target: "http://localhost:8080", secure: false, changeOrigin: false },
  "/wsapi": { target: "http://localhost:8085", secure: false, changeOrigin: false, ws: true },
};

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      // The shared protocol package lives outside this project root, so Vite does not watch it by default.
      // With preserveSymlinks its modules are known by their node_modules path, while the watcher reports the
      // real path: map one to the other, drop the stale modules and reload the page.
      name: "watch-protocol",
      configureServer(server) {
        const real = path.resolve(__dirname, "../agent-service-v2/protocol/src");
        const linked = path.resolve(__dirname, "node_modules/@texera-v2/protocol/src");
        server.watcher.add(real);
        const onFile = (file: string) => {
          if (!file.startsWith(real) || file.endsWith(".spec.ts")) return;
          for (const candidate of [file, linked + file.slice(real.length)]) {
            for (const mod of server.moduleGraph.getModulesByFile(candidate) ?? []) {
              server.moduleGraph.invalidateModule(mod);
            }
          }
          server.ws.send({ type: "full-reload" });
        };
        server.watcher.on("change", onFile);
        server.watcher.on("add", onFile);
      },
    },
  ],
  resolve: {
    alias: { "@": path.resolve(__dirname, "src") },
    // @texera-v2/protocol is a file: link to ../agent-service-v2/protocol; resolve its zod from here.
    preserveSymlinks: true,
    dedupe: ["zod", "react", "react-dom", "yjs", "ajv"],
  },
  server: { port: 5173, strictPort: true, proxy },
  // @texera-v2/protocol is linked source that changes with the backend: never serve a stale pre-bundle.
  // Its CommonJS dependencies still need pre-bundling, so list them explicitly.
  optimizeDeps: { exclude: ["@texera-v2/protocol"], include: ["ajv", "yjs", "zod"] },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.spec.{ts,tsx}"],
    css: false,
    passWithNoTests: true,
  },
});

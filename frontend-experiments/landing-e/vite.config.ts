import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { texeraProxy } from "../shared/vite-proxy";

export default defineConfig({
  plugins: [react()],
  publicDir: "../shared/public",
  server: { port: 5175, strictPort: true, proxy: texeraProxy },
});

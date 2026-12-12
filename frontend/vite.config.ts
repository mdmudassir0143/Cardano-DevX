import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { nodePolyfills } from "vite-plugin-node-polyfills";
import type { ProxyOptions } from "vite";
import { defineConfig } from "vitest/config";

// Koios answers browsers without CORS headers, and rejects Mesh's `Authorization: Bearer undefined`.
// The dev and preview servers forward /koios to it, same origin, with that header dropped.
const koiosProxy: Record<string, ProxyOptions> = {
  "/koios": {
    target: "https://preprod.koios.rest",
    changeOrigin: true,
    rewrite: (p: string) => p.replace(/^\/koios/, "/api/v1"),
    configure: (proxy) => {
      proxy.on("proxyReq", (req) => {
        if (req.getHeader("authorization") === "Bearer undefined") req.removeHeader("authorization");
      });
    },
  },
};

// Mesh needs Buffer, process and global in the browser. The polyfills are
// only pulled in by chunks that import Mesh, so the landing route stays light.
export default defineConfig({
  plugins: [react(), tailwindcss(), nodePolyfills({ include: ["buffer", "process", "util", "stream", "events", "crypto"], globals: { Buffer: true, process: true, global: true } })],
  // preserveSymlinks: the linked off-chain package resolves its imports (buffer shims,
  // Mesh) from this package, so the polyfill aliases apply to it too.
  resolve: { preserveSymlinks: true, alias: { "@": path.resolve(import.meta.dirname, "src") } },
  build: { target: "es2022" },
  server: { proxy: koiosProxy },
  preview: { proxy: koiosProxy },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    css: false,
  },
});

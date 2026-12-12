import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { nodePolyfills } from "vite-plugin-node-polyfills";
import { defineConfig } from "vitest/config";

// Mesh needs Buffer, process and global in the browser. The polyfills are
// only pulled in by chunks that import Mesh, so the landing route stays light.
export default defineConfig({
  plugins: [react(), tailwindcss(), nodePolyfills({ include: ["buffer", "process", "util", "stream", "events", "crypto"], globals: { Buffer: true, process: true, global: true } })],
  // preserveSymlinks: the linked off-chain package resolves its imports (buffer shims,
  // Mesh) from this package, so the polyfill aliases apply to it too.
  resolve: { preserveSymlinks: true, alias: { "@": path.resolve(import.meta.dirname, "src") } },
  build: { target: "es2022" },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    css: false,
  },
});

import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const apiTarget = process.env.HARNESS_API_TARGET ?? "http://127.0.0.1:3210";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": { target: apiTarget, changeOrigin: true },
      "/health": { target: apiTarget, changeOrigin: true }
    }
  },
  build: {
    outDir: "dist",
    chunkSizeWarningLimit: 4_000
  }
});

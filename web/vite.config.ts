import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  server: {
    fs: { allow: [".."] },
    proxy: { "/api": "http://localhost:4173" },
  },
  build: { chunkSizeWarningLimit: 1500 },
});

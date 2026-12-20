import { defineConfig } from "vite";

// The proxy sends every /api/... call from the page to the FastAPI backend.
export default defineConfig({
  server: {
    proxy: {
      "/api": "http://127.0.0.1:8000",
    },
  },
});

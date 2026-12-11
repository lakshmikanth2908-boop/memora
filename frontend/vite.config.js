import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// /api calls are proxied to FastAPI, so there are no CORS or URL settings to manage.
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { "/api": "http://localhost:8000" } },
});
